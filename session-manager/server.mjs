import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { URL, pathToFileURL } from "node:url";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

function boundedInteger(name, fallback, min, max) {
  const raw = process.env[name] || String(fallback);
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return value;
}
const PORT = boundedInteger("SESSION_MANAGER_PORT", 8090, 1, 65535);
const CONTAINER_PORT = boundedInteger("SESSION_CONTAINER_PORT", 8080, 1, 65535);
const IMAGE = process.env.SESSION_EMULATOR_IMAGE || "";
const ICE_SERVERS_JSON = process.env.SESSION_WEBRTC_ICE_SERVERS_JSON || "";
if (ICE_SERVERS_JSON) {
  if (ICE_SERVERS_JSON.length > 16_384) throw new Error("SESSION_WEBRTC_ICE_SERVERS_JSON exceeds 16 KiB");
  let iceServers;
  try { iceServers = JSON.parse(ICE_SERVERS_JSON); }
  catch { throw new Error("SESSION_WEBRTC_ICE_SERVERS_JSON must be valid JSON"); }
  if (!Array.isArray(iceServers) || iceServers.length < 1 || iceServers.length > 16) {
    throw new Error("SESSION_WEBRTC_ICE_SERVERS_JSON must be an array containing 1-16 ICE servers");
  }
  for (const server of iceServers) {
    const urls = typeof server?.urls === "string" ? [server.urls] : server?.urls;
    if (!Array.isArray(urls) || urls.length < 1 || urls.length > 8 ||
        urls.some(url => typeof url !== "string" || !url.trim())) {
      throw new Error("Each ICE server must contain 1-8 non-empty URL strings");
    }
    if (server.username != null && typeof server.username !== "string") {
      throw new Error("ICE server username must be a string");
    }
    if (server.credential != null && typeof server.credential !== "string") {
      throw new Error("ICE server credential must be a string");
    }
  }
}
const SECRET = process.env.SESSION_OWNER_HMAC_SECRET || "";
const DOCKER = process.env.DOCKER_BIN || "docker";
const MAX_SESSIONS = boundedInteger("SESSION_MAX_ACTIVE", 8, 1, 100);
const TTL_MS = boundedInteger("SESSION_TTL_MINUTES", 60, 1, 1440) * 60_000;
const MEMORY = process.env.SESSION_MEMORY_LIMIT || "4g";
const CPU = process.env.SESSION_CPU_LIMIT || "4";
const PIDS = String(process.env.SESSION_PIDS_LIMIT || "4096");
const ENABLE_KVM = process.env.SESSION_ENABLE_KVM !== "false";
const MAX_APK_BYTES = 256 * 1024 * 1024;
const sessions = new Map();
let pendingSessions = 0;
const locks = new Map();
const requestCounts = new Map();

export function hasSessionCapacity(activeCount, pendingCount, maxSessions) {
  return activeCount + pendingCount < maxSessions;
}

export function ownerDigest(owner, secret = SECRET) {
  if (!owner || !secret) throw new Error("Authenticated owner and HMAC secret are required");
  return crypto.createHmac("sha256", secret).update(owner.toLowerCase()).digest("hex");
}
export function parseSessionPath(pathname) {
  const match = pathname.match(/^\/session\/([0-9a-f-]{36})(\/.*)?$/i);
  if (!match) return null;
  return { id: match[1], path: match[2] || "/" };
}
export function sessionIsExpired(session, now = Date.now()) {
  return Number(session.expiresAt) <= now;
}
function runDocker(args, timeout = 120_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(DOCKER, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", done = false;
    const timer = setTimeout(() => {
      if (!done) { child.kill("SIGKILL"); reject(new Error("Docker command timed out")); done = true; }
    }, timeout);
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", error => { if (!done) { done = true; clearTimeout(timer); reject(error); } });
    child.on("close", code => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || `Docker exited with code ${code}`));
    });
  });
}
function runDockerBuffer(args, timeout = 30_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(DOCKER, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [], stderr = [];
    let done = false;
    const timer = setTimeout(() => {
      if (!done) { done = true; child.kill("SIGKILL"); reject(new Error("Docker command timed out")); }
    }, timeout);
    child.stdout.on("data", chunk => stdout.push(Buffer.from(chunk)));
    child.stderr.on("data", chunk => stderr.push(Buffer.from(chunk)));
    child.on("error", error => {
      if (!done) { done = true; clearTimeout(timer); reject(error); }
    });
    child.on("close", code => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(stdout));
      else reject(new Error(Buffer.concat(stderr).toString("utf8").trim() || `Docker exited with code ${code}`));
    });
  });
}
function lockFor(key, fn) {
  const prior = locks.get(key) || Promise.resolve();
  const next = prior.catch(() => {}).then(fn);
  locks.set(key, next);
  return next.finally(() => { if (locks.get(key) === next) locks.delete(key); });
}
function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(data), "cache-control": "no-store" });
  res.end(data);
}
function readOwner(req) {
  const owner = String(req.headers["x-authenticated-user"] || "").trim();
  if (!owner || owner.length > 320 || /[\r\n]/.test(owner)) return "";
  return owner;
}
function checkRate(ownerHash) {
  const now = Date.now();
  const record = requestCounts.get(ownerHash) || { start: now, count: 0 };
  if (now - record.start > 60_000) { record.start = now; record.count = 0; }
  record.count++;
  requestCounts.set(ownerHash, record);
  return record.count <= 120;
}
function publicSession(session) {
  return { id: session.id, state: session.state, createdAt: session.createdAt, expiresAt: session.expiresAt, gatewayPath: `/session/${session.id}` };
}
export function isValidScreenshotPng(png) {
  return Buffer.isBuffer(png) && png.length >= 8 && png.length <= 6 * 1024 * 1024 &&
    png.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
}
export function isValidUiHierarchy(xml) {
  if (!Buffer.isBuffer(xml) || !xml.length || xml.length > 1_048_576) return false;
  return xml.toString("utf8").includes("<hierarchy");
}

export function validateAndroidPackageName(value) {
  return typeof value === "string" && value.length <= 255 &&
    /^(?:[A-Za-z_][A-Za-z0-9_]*\.)+[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

export function validateApkUploadHeaders(contentType, contentLength) {
  const type = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/vnd.android.package-archive" && type !== "application/octet-stream") return { ok: false, status: 415, error: "Upload must be an APK file" };
  if (contentLength != null && (!/^\d+$/.test(String(contentLength)) || Number(contentLength) > MAX_APK_BYTES)) return { ok: false, status: 413, error: "APK exceeds the 256 MiB upload limit" };
  return { ok: true };
}

export function isEmulatorReadyResponse(statusCode, body) {
  if (statusCode !== 200 || typeof body !== "string" || body.length > 1_048_576) return false;
  try {
    const payload = JSON.parse(body);
    return payload?.booted === true;
  } catch {
    return false;
  }
}

function waitForGateway(port, timeoutMs = 120_000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    let settled = false;
    let retryScheduled = false;
    const retry = () => {
      if (settled || retryScheduled) return;
      if (Date.now() - started >= timeoutMs) {
        settled = true;
        reject(new Error("Android emulator gateway did not report booted=true before timeout"));
      } else {
        retryScheduled = true;
        setTimeout(() => {
          retryScheduled = false;
          probe();
        }, 1000);
      }
    };
    const probe = () => {
      if (settled) return;
      const request = http.get({
        hostname: "127.0.0.1",
        port,
        path: "/api/v1/emulator/status",
        timeout: 3000,
        headers: { accept: "application/json" }
      }, response => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", chunk => {
          body += chunk;
          if (body.length > 1_048_576) response.destroy();
        });
        response.on("end", () => {
          if (settled) return;
          if (isEmulatorReadyResponse(response.statusCode, body)) {
            settled = true;
            resolve();
          } else retry();
        });
        response.on("error", retry);
      });
      request.on("timeout", () => request.destroy());
      request.on("error", retry);
    };
    probe();
  });
}
async function createSession(ownerHash) {
  if (!IMAGE) throw new Error("SESSION_EMULATOR_IMAGE is not configured");
  if (!hasSessionCapacity(sessions.size, pendingSessions, MAX_SESSIONS)) {
    throw new Error("The emulator session capacity is full");
  }
  // Reserve capacity before the first asynchronous Docker operation so requests
  // from different owners cannot all pass the global limit concurrently.
  pendingSessions++;
  try {
    const id = crypto.randomUUID();
    const name = `ea-session-${id}`;
    const networkName = `ea-net-${id}`;
    const createdAt = Date.now();
    const expiresAt = createdAt + TTL_MS;
    const args = [
      "run", "--detach", "--rm", "--name", name,
      "--label", "emulator-android.managed=true",
      "--label", `emulator-android.session-id=${id}`,
      "--label", `emulator-android.owner-hash=${ownerHash}`,
      "--label", `emulator-android.expires-at=${expiresAt}`,
      "--label", `emulator-android.created-at=${createdAt}`,
      "--label", `emulator-android.network=${networkName}`,
      "--network", networkName,
      "--publish", `127.0.0.1::${CONTAINER_PORT}`,
      "--memory", MEMORY, "--cpus", CPU, "--pids-limit", PIDS,
      "--security-opt", "no-new-privileges", "--cap-drop", "ALL"
    ];
    if (ENABLE_KVM) args.push("--device", "/dev/kvm:/dev/kvm:rwm");
    if (ICE_SERVERS_JSON) args.push("--env", `WEBRTC_ICE_SERVERS_JSON=${ICE_SERVERS_JSON}`);
    args.push(IMAGE);
    await runDocker(["network", "create", "--driver", "bridge", "--label", "emulator-android.managed=true", networkName]);
    let containerId = "";
    try {
      containerId = await runDocker(args);
      const mapping = await runDocker(["port", containerId, `${CONTAINER_PORT}/tcp`]);
      const match = mapping.match(/127\.0\.0\.1:(\d+)/);
      if (!match) throw new Error("Docker did not publish the gateway on loopback");
      const hostPort = Number(match[1]);
      await waitForGateway(hostPort);
      const session = { id, name, networkName, containerId, hostPort, ownerHash, createdAt, expiresAt, state: "running" };
      sessions.set(id, session);
      return session;
    } catch (error) {
      if (containerId) await runDocker(["stop", containerId]).catch(() => {});
      await runDocker(["network", "rm", networkName]).catch(() => {});
      throw error;
    }
  } finally {
    pendingSessions--;
  }
}
async function stopSession(session) {
  session.state = "stopping";
  await runDocker(["stop", session.containerId]).catch(async () => runDocker(["rm", "--force", session.containerId]).catch(() => {}));
  if (session.networkName) await runDocker(["network", "rm", session.networkName]).catch(() => {});
  sessions.delete(session.id);
}
async function recoverSessions() {
  const raw = await runDocker(["ps", "--quiet", "--filter", "label=emulator-android.managed=true"]).catch(() => "");
  for (const id of raw.split(/\s+/).filter(Boolean)) {
    try {
      const info = JSON.parse(await runDocker(["inspect", id]))[0];
      const labels = info.Config.Labels || {};
      const sessionId = labels["emulator-android.session-id"];
      const ownerHash = labels["emulator-android.owner-hash"];
      const expiresAt = Number(labels["emulator-android.expires-at"]);
      const networkName = labels["emulator-android.network"];
      const portInfo = info.NetworkSettings.Ports?.[`${CONTAINER_PORT}/tcp`]?.[0];
      if (!sessionId || !ownerHash || !expiresAt || !networkName || !portInfo || sessionIsExpired({ expiresAt })) {
        await runDocker(["stop", id]).catch(() => {});
        if (networkName) await runDocker(["network", "rm", networkName]).catch(() => {});
        continue;
      }
      sessions.set(sessionId, { id: sessionId, name: info.Name.replace(/^\//, ""), networkName, containerId: id, hostPort: Number(portInfo.HostPort), ownerHash, createdAt: Number(labels["emulator-android.created-at"] || Date.now()), expiresAt, state: "running" });
    } catch { /* Ignore containers that disappear during recovery. */ }
  }
  const networks = await runDocker(["network", "ls", "--quiet", "--filter", "label=emulator-android.managed=true"]).catch(() => "");
  for (const networkId of networks.split(/\s+/).filter(Boolean)) {
    try {
      const network = JSON.parse(await runDocker(["network", "inspect", networkId]))[0];
      if (![...sessions.values()].some(session => session.networkName === network.Name)) {
        await runDocker(["network", "rm", networkId]).catch(() => {});
      }
    } catch { /* Ignore networks removed during recovery. */ }
  }
}
async function installApk(session, req) {
  const validation = validateApkUploadHeaders(req.headers["content-type"], req.headers["content-length"]);
  if (!validation.ok) throw Object.assign(new Error(validation.error), { statusCode: validation.status });
  const directory = await mkdtemp(join(tmpdir(), "emulator-apk-"));
  const hostFile = join(directory, "upload.apk");
  let total = 0;
  const limiter = new Transform({ transform(chunk, encoding, callback) {
    total += chunk.length;
    if (total > MAX_APK_BYTES) callback(Object.assign(new Error("APK exceeds the 256 MiB upload limit"), { statusCode: 413 }));
    else callback(null, chunk);
  }});
  try {
    await pipeline(req, limiter, createWriteStream(hostFile, { flags: "wx", mode: 0o600 }));
    if (!total) throw Object.assign(new Error("Uploaded APK is empty"), { statusCode: 400 });
    await runDocker(["cp", hostFile, `${session.containerId}:/tmp/emulator-upload.apk`]);
    const output = await runDocker(["exec", session.containerId, "/android/sdk/platform-tools/adb", "install", "-r", "/tmp/emulator-upload.apk"], 180_000);
    return { installed: true, bytes: total, output: output.slice(-2000) };
  } finally {
    await runDocker(["exec", session.containerId, "rm", "-f", "/tmp/emulator-upload.apk"]).catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
}
function proxyRequest(req, res, session, path) {
  const proxy = http.request({ hostname: "127.0.0.1", port: session.hostPort, method: req.method, path, headers: { ...Object.fromEntries(Object.entries(req.headers).filter(([key]) => key.toLowerCase() !== "x-authenticated-user")), host: `127.0.0.1:${session.hostPort}` } }, upstream => {
    res.writeHead(upstream.statusCode || 502, upstream.headers);
    upstream.pipe(res);
  });
  proxy.on("error", () => { if (!res.headersSent) send(res, 502, { error: "Emulator gateway unavailable" }); else res.destroy(); });
  req.pipe(proxy);
}
const server = http.createServer(async (req, res) => {
  const owner = readOwner(req);
  if (!owner) return send(res, 401, { error: "Authentication required" });
  let ownerHash;
  try { ownerHash = ownerDigest(owner); } catch { return send(res, 503, { error: "Session manager is not configured securely" }); }
  if (!checkRate(ownerHash)) return send(res, 429, { error: "Rate limit exceeded" });
  const url = new URL(req.url, "http://session-manager.local");
  if (url.pathname === "/healthz" && req.method === "GET") return send(res, 200, { ok: true });
  if (url.pathname === "/control/sessions" && req.method === "GET") {
    return send(res, 200, { sessions: [...sessions.values()].filter(s => s.ownerHash === ownerHash).map(publicSession) });
  }
  if (url.pathname === "/control/sessions" && req.method === "POST") {
    return lockFor(ownerHash, async () => {
      const existing = [...sessions.values()].find(s => s.ownerHash === ownerHash && s.state === "running" && !sessionIsExpired(s));
      if (existing) return send(res, 200, publicSession(existing));
      try { const session = await createSession(ownerHash); return send(res, 201, publicSession(session)); }
      catch (error) { return send(res, 503, { error: error.message }); }
    }).catch(error => send(res, 500, { error: error.message }));
  }
  const apkMatch = url.pathname.match(/^\/control\/sessions\/([0-9a-f-]{36})\/apk$/i);
  if (apkMatch && req.method === "POST") {
    const headerValidation = validateApkUploadHeaders(req.headers["content-type"], req.headers["content-length"]);
    if (!headerValidation.ok) {
      req.resume();
      return send(res, headerValidation.status, { error: headerValidation.error });
    }
    return lockFor(ownerHash, async () => {
      const session = sessions.get(apkMatch[1]);
      if (!session || session.ownerHash !== ownerHash || session.state !== "running" || sessionIsExpired(session)) {
        req.resume();
        return send(res, 404, { error: "Session not found or expired" });
      }
      try { return send(res, 200, await installApk(session, req)); }
      catch (error) { return send(res, error.statusCode || 502, { error: error.message }); }
    }).catch(error => send(res, 500, { error: error.message }));
  }
  const launchMatch = url.pathname.match(/^\/control\/sessions\/([0-9a-f-]{36})\/launch$/i);
  if (launchMatch && req.method === "POST") {
    let body = "";
    let tooLarge = false;
    req.setEncoding("utf8");
    req.on("data", chunk => {
      if (tooLarge) return;
      body += chunk;
      if (Buffer.byteLength(body) > 4096) {
        tooLarge = true;
        body = "";
      }
    });
    req.on("end", () => {
      if (tooLarge) return send(res, 413, { error: "Launch request is too large" });
      let packageName;
      try { packageName = JSON.parse(body)?.packageName; }
      catch { return send(res, 400, { error: "Request body must be JSON" }); }
      if (!validateAndroidPackageName(packageName)) return send(res, 400, { error: "Enter a valid Android package name" });
      return lockFor(ownerHash, async () => {
        const session = sessions.get(launchMatch[1]);
        if (!session || session.ownerHash !== ownerHash || session.state !== "running" || sessionIsExpired(session)) {
          return send(res, 404, { error: "Session not found or expired" });
        }
        try {
          const output = await runDocker(["exec", session.containerId, "/android/sdk/platform-tools/adb", "shell", "monkey", "-p", packageName, "1"], 30_000);
          return send(res, 200, { launched: true, packageName, output: output.slice(-1000) });
        } catch (error) { return send(res, 502, { error: error.message }); }
      }).catch(error => send(res, 500, { error: error.message }));
    });
    return;
  }
  const visualMatch = url.pathname.match(/^\/control\/sessions\/([0-9a-f-]{36})\/(screenshot|ui-hierarchy)$/i);
  if (visualMatch && req.method === "GET") {
    return lockFor(ownerHash, async () => {
      const session = sessions.get(visualMatch[1]);
      if (!session || session.ownerHash !== ownerHash || session.state !== "running" || sessionIsExpired(session)) {
        return send(res, 404, { error: "Session not found or expired" });
      }
      try {
        if (visualMatch[2] === "screenshot") {
          const png = await runDockerBuffer(["exec", session.containerId, "/android/sdk/platform-tools/adb", "exec-out", "screencap", "-p"], 30_000);
          if (!isValidScreenshotPng(png)) {
            throw new Error("Android emulator returned an invalid or oversized PNG screenshot");
          }
          res.writeHead(200, { "content-type": "image/png", "content-length": png.length, "cache-control": "no-store" });
          return res.end(png);
        }
        await runDocker(["exec", session.containerId, "/android/sdk/platform-tools/adb", "shell", "uiautomator", "dump", "/sdcard/tagai-window.xml"], 30_000);
        const xml = await runDockerBuffer(["exec", session.containerId, "/android/sdk/platform-tools/adb", "exec-out", "cat", "/sdcard/tagai-window.xml"], 15_000);
        if (!isValidUiHierarchy(xml)) {
          throw new Error("Android emulator returned an invalid or oversized UI hierarchy");
        }
        res.writeHead(200, { "content-type": "application/xml; charset=utf-8", "content-length": xml.length, "cache-control": "no-store" });
        return res.end(xml);
      } catch (error) {
        return send(res, 502, { error: error.message });
      }
    }).catch(error => send(res, 500, { error: error.message }));
  }
  const stopMatch = url.pathname.match(/^\/control\/sessions\/([0-9a-f-]{36})$/i);
  if (stopMatch && req.method === "DELETE") {
    return lockFor(ownerHash, async () => {
      const session = sessions.get(stopMatch[1]);
      if (!session || session.ownerHash !== ownerHash) return send(res, 404, { error: "Session not found" });
      try { await stopSession(session); return send(res, 200, { stopped: true }); }
      catch (error) { return send(res, 502, { error: error.message }); }
    }).catch(error => send(res, 500, { error: error.message }));
  }
  const route = parseSessionPath(url.pathname);
  if (route) {
    const session = sessions.get(route.id);
    if (!session || session.ownerHash !== ownerHash || sessionIsExpired(session)) return send(res, 404, { error: "Session not found or expired" });
    proxyRequest(req, res, session, route.path + url.search);
    return;
  }
  return send(res, 404, { error: "Not found" });
});
server.on("upgrade", (req, socket, head) => {
  const owner = readOwner(req);
  let ownerHash = "";
  try { ownerHash = ownerDigest(owner); } catch {}
  const url = new URL(req.url, "http://session-manager.local");
  const route = parseSessionPath(url.pathname);
  const session = route && sessions.get(route.id);
  if (!ownerHash || !session || session.ownerHash !== ownerHash || sessionIsExpired(session)) {
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  const upstream = net.connect(session.hostPort, "127.0.0.1", () => {
    const path = route.path + url.search;
    const headers = Object.entries(req.headers)
      .filter(([key]) => key.toLowerCase() !== "x-authenticated-user" && key.toLowerCase() !== "host")
      .map(([key, value]) => `${key}: ${value}`);
    headers.push(`Host: 127.0.0.1:${session.hostPort}`);
    upstream.write(`${req.method} ${path} HTTP/${req.httpVersion}\r\n${headers.join("\r\n")}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (SECRET.length < 32) {
    console.error("SESSION_OWNER_HMAC_SECRET must contain at least 32 characters");
    process.exitCode = 1;
  } else {
    recoverSessions().then(() => {
      server.listen(PORT, "127.0.0.1", () => console.log(`Session manager listening on 127.0.0.1:${PORT}; recovered ${sessions.size} session(s)`));
    }).catch(error => {
      console.error("Session recovery failed:", error.message);
      process.exitCode = 1;
    });
    const sweeper = setInterval(() => {
      for (const session of sessions.values()) if (sessionIsExpired(session)) stopSession(session).catch(() => {});
      for (const [key, record] of requestCounts) if (Date.now() - record.start > 120_000) requestCounts.delete(key);
    }, 15_000);
    sweeper.unref();
    process.on("SIGTERM", () => { clearInterval(sweeper); server.close(); });
    process.on("SIGINT", () => { clearInterval(sweeper); server.close(); });
  }
}
