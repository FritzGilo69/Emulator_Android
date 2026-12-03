import { useEffect, useMemo, useRef, useState } from "react";
import { Emulator } from "android-emulator-webrtc/dist/index.js";
import { validateGatewayUrl } from "./gateway-url.js";

const initialGps = { latitude: "37.422", longitude: "-122.0841", altitude: "0", heading: "0", speed: "0" };

export default function App() {
  const emulatorRef = useRef(null);
  const [gateway, setGateway] = useState("http://localhost:8080");
  const [token, setToken] = useState("");
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState("disconnected");
  const [error, setError] = useState("");
  const [muted, setMuted] = useState(true);
  const [volume, setVolume] = useState(0.7);
  const [gps, setGps] = useState(initialGps);
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [session, setSession] = useState(null);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [apkFile, setApkFile] = useState(null);
  const [apkBusy, setApkBusy] = useState(false);
  const [apkMessage, setApkMessage] = useState("");
  const [packageName, setPackageName] = useState("");
  const [launchBusy, setLaunchBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/control/sessions", { credentials: "same-origin", signal: controller.signal })
      .then(async response => {
        if (!response.ok) return null;
        return response.json();
      })
      .then(data => {
        const active = data?.sessions?.[0];
        if (!active) return;
        setSession(active);
        setGateway(window.location.origin + active.gatewayPath);
      })
      .catch(error => {
        if (error?.name !== "AbortError") console.warn("Could not restore emulator session:", error);
      });
    return () => controller.abort();
  }, []);

  async function startIsolatedSession() {
    setSessionBusy(true);
    setError("");
    try {
      const response = await fetch("/control/sessions", { method: "POST", credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Session request failed (" + response.status + ")");
      setSession(data);
      setGateway(window.location.origin + data.gatewayPath);
      setState("disconnected");
      setConnected(false);
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setSessionBusy(false);
    }
  }

  async function stopIsolatedSession() {
    if (!session?.id) return;
    setSessionBusy(true);
    setError("");
    try {
      const response = await fetch("/control/sessions/" + session.id, { method: "DELETE", credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Stop request failed (" + response.status + ")");
      setConnected(false);
      setState("disconnected");
      setSession(null);
      setGateway(window.location.origin);
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setSessionBusy(false);
    }
  }

  async function uploadApk(event) {
    event.preventDefault();
    if (!session?.id || !apkFile) return;
    if (apkFile.size === 0 || apkFile.size > 256 * 1024 * 1024) {
      setApkMessage("Choose a non-empty APK no larger than 256 MiB.");
      return;
    }
    setApkBusy(true);
    setApkMessage("Uploading and installing APK…");
    try {
      const response = await fetch("/control/sessions/" + session.id + "/apk", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/vnd.android.package-archive" },
        body: apkFile
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "APK install failed (" + response.status + ")");
      setApkMessage("Installed successfully (" + Math.round(data.bytes / 1024) + " KiB). Open the app from the emulator's app launcher.");
      setApkFile(null);
      event.target.reset();
    } catch (err) {
      setApkMessage(err?.message || String(err));
    } finally {
      setApkBusy(false);
    }
  }

  async function launchInstalledApp() {
    if (!session?.id || !packageName.trim()) return;
    setLaunchBusy(true);
    setApkMessage("Launching app…");
    try {
      const response = await fetch("/control/sessions/" + session.id + "/launch", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packageName: packageName.trim() })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "App launch failed (" + response.status + ")");
      setApkMessage("Launch command sent to " + data.packageName + ".");
    } catch (err) {
      setApkMessage(err?.message || String(err));
    } finally {
      setLaunchBusy(false);
    }
  }

  const auth = useMemo(() => token.trim() ? ({
    authHeader: () => ({ Authorization: `Bearer ${token.trim()}` }),
    unauthorized: () => {
      setConnected(false);
      setState("disconnected");
      setError("Gateway rejected the session token. Re-authenticate and reconnect.");
    }
  }) : null, [token]);

  function connect(event) {
    event.preventDefault();
    setError("");
    const validation = validateGatewayUrl(gateway);
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    setGateway(validation.url);
    setState("connecting");
    setConnected(true);
  }

  function disconnect() {
    setConnected(false);
    setState("disconnected");
    setError("");
  }

  function sendKey(key) {
    if (!emulatorRef.current) return;
    emulatorRef.current.sendKey(key);
  }

  const gpsPayload = gpsEnabled ? Object.fromEntries(
    Object.entries(gps).map(([key, value]) => [key, Number(value)])
  ) : undefined;

  const gpsValid = !gpsEnabled || (
    Object.values(gps).every((value) => value.trim() !== "" && Number.isFinite(Number(value))) &&
    Number(gps.latitude) >= -90 && Number(gps.latitude) <= 90 &&
    Number(gps.longitude) >= -180 && Number(gps.longitude) <= 180 &&
    Number(gps.heading) >= 0 && Number(gps.heading) <= 360 &&
    Number(gps.speed) >= 0
  );

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">A</div>
          <div><strong>Emulator Android</strong><span>Remote device workspace</span></div>
        </div>
        <div className={`connection-pill ${state}`}><i />{state}</div>
      </header>

      <section className="intro">
        <div>
          <p className="eyebrow">ANDROID DEVICE LAB</p>
          <h1>Test on a real Android environment.</h1>
          <p className="subhead">Connect to your secured emulator gateway to view the live device, interact with apps, and control hardware inputs.</p>
        </div>
      </section>

      <section className="workspace">
        <div className="device-column">
          <div className="panel device-panel">
            <div className="panel-heading">
              <div><strong>Device screen</strong><span>Live WebRTC stream</span></div>
              <div className="screen-actions">
                <button className="icon-button" onClick={() => setMuted(!muted)} disabled={state !== "connected"} title={muted ? "Unmute audio" : "Mute audio"}>{muted ? "Audio off" : "Audio on"}</button>
                <button className="icon-button" onClick={disconnect} disabled={!connected}>Disconnect</button>
              </div>
            </div>
            <div className="screen-stage">
              {connected ? (
                <Emulator
                  ref={emulatorRef}
                  uri={gateway.trim()}
                  auth={auth}
                  muted={muted}
                  volume={volume}
                  gps={gpsValid ? gpsPayload : undefined}
                  onStateChange={(next) => {
                    setState(next);
                    if (next === "disconnected") setConnected(false);
                    if (next === "connected") setError("");
                  }}
                  onError={(err) => {
                    setConnected(false);
                    setError(err?.message || String(err));
                    setState("disconnected");
                  }}
                />
              ) : (
                <div className="screen-placeholder">
                  <div className="phone-outline"><div className="phone-speaker" /><div className="phone-orbit">A</div><div className="phone-home" /></div>
                  <strong>Your emulator screen appears here</strong>
                  <span>Connect to a running, authenticated gateway to begin.</span>
                </div>
              )}
            </div>
            <div className="device-footer"><span>Interactive display</span><span>Touch · Mouse · Keyboard · Audio</span></div>
          </div>
          <div className="panel hardware-panel">
            <div className="panel-heading"><div><strong>Hardware controls</strong><span>Send device buttons to Android</span></div></div>
            <div className="hardware-buttons">
              <button onClick={() => sendKey("GoBack")} disabled={state !== "connected"}>Back</button>
              <button onClick={() => sendKey("GoHome")} disabled={state !== "connected"}>Home</button>
              <button onClick={() => sendKey("AppSwitch")} disabled={state !== "connected"}>Recent apps</button>
              <button onClick={() => sendKey("Power")} disabled={state !== "connected"}>Power</button>
              <button onClick={() => sendKey("AudioVolumeDown")} disabled={state !== "connected"}>Volume −</button>
              <button onClick={() => sendKey("AudioVolumeUp")} disabled={state !== "connected"}>Volume +</button>
            </div>
            <label className="range-row"><span>Audio volume</span><input type="range" min="0" max="1" step="0.05" value={volume} onChange={(e) => setVolume(Number(e.target.value))} /><output>{Math.round(volume * 100)}%</output></label>
          </div>
        </div>

        <aside className="side-column">
          <form className="panel connect-panel" onSubmit={connect}>
            <div className="panel-heading"><div><strong>Gateway connection</strong><span>Secure signaling endpoint</span></div></div>
            <div className="session-manager">
              {session ? (
                <>
                  <p className="security-note">Isolated session <strong>{session.id.slice(0, 8)}</strong> · expires {new Date(session.expiresAt).toLocaleTimeString()}</p>
                  <button className="secondary-button" type="button" onClick={stopIsolatedSession} disabled={sessionBusy || connected}>Stop isolated emulator</button>
                </>
              ) : (
                <button className="secondary-button" type="button" onClick={startIsolatedSession} disabled={sessionBusy || connected}>
                  {sessionBusy ? "Starting isolated emulator…" : "Create isolated emulator session"}
                </button>
              )}
            </div>
            <label>Gateway URL<input value={gateway} onChange={(e) => setGateway(e.target.value)} placeholder="https://your-gateway.example.com" required /></label>
            <label>REST API token <span className="optional">used for REST status and GPS requests</span><input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Bearer token" autoComplete="off" /></label>
            <p className="security-note">Token stays in page memory and is not saved. The upstream client does not attach this bearer token to WebSocket signaling; the gateway must separately secure WebSocket sessions (for example with a same-origin HttpOnly session cookie). Use HTTPS outside localhost.</p>
            <button className="primary-button" type="submit" disabled={connected || state === "connecting" || !gateway.trim()}>Connect to emulator</button>
            {connected && <button className="secondary-button" type="button" onClick={disconnect}>End session</button>}
            {error && <p className="error-message" role="alert">{error}</p>}
          </form>

          <section className="panel apk-panel">
            <div className="panel-heading"><div><strong>Install an APK</strong><span>Upload an app to this isolated device</span></div></div>
            <form onSubmit={uploadApk}>
              <label>APK file<input type="file" accept=".apk,application/vnd.android.package-archive" onChange={(event) => { setApkFile(event.target.files?.[0] || null); setApkMessage(""); }} disabled={!session || apkBusy} /></label>
              <p className="security-note">APK uploads are limited to 256 MiB and are installed only into your active isolated session. Split APK sets are not supported by this uploader yet.</p>
              <label>Android package name<input value={packageName} onChange={(event) => setPackageName(event.target.value)} placeholder="com.example.myapp" disabled={!session || launchBusy} autoComplete="off" /></label>
              <button className="secondary-button" type="button" onClick={launchInstalledApp} disabled={!session || !packageName.trim() || launchBusy}>{launchBusy ? "Launching…" : "Launch installed app"}</button>
              <button className="primary-button" type="submit" disabled={!session || !apkFile || apkBusy}>{apkBusy ? "Installing APK…" : "Upload and install"}</button>
              {apkMessage && <p className="security-note" role="status">{apkMessage}</p>}
            </form>
          </section>

          <section className="panel gps-panel">
            <div className="panel-heading"><div><strong>Mock location</strong><span>Send GPS coordinates to the device</span></div></div>
            <label className="toggle-row"><span>Enable location override</span><input type="checkbox" checked={gpsEnabled} onChange={(e) => setGpsEnabled(e.target.checked)} /></label>
            <div className="gps-grid">
              {Object.entries(gps).map(([key, value]) => (
                <label key={key}>{key}<input
                  type="number"
                  step="any"
                  min={key === "latitude" ? -90 : key === "longitude" ? -180 : key === "heading" || key === "speed" ? 0 : undefined}
                  max={key === "latitude" ? 90 : key === "longitude" ? 180 : key === "heading" ? 360 : undefined}
                  value={value}
                  onChange={(e) => setGps((old) => ({ ...old, [key]: e.target.value }))}
                  disabled={!gpsEnabled}
                  aria-invalid={gpsEnabled && !gpsValid}
                /></label>
              ))}
            </div>
            {!gpsValid && <p className="error-message" role="alert">Enter valid coordinates: latitude −90 to 90, longitude −180 to 180, heading 0 to 360, and non-negative speed.</p>}
            <p className="security-note">Location updates require gateway support. Disable the override to stop sending mock coordinates. Coordinates are validated before being sent.</p>
          </section>

          <section className="notice-panel">
            <strong>Emulator session</strong>
            <p>Create an isolated emulator session above, or connect to a separately managed gateway. Remote access must use authenticated HTTPS and must never expose the emulator's native gRPC port directly to the internet.</p>
          </section>
        </aside>
      </section>
      <footer>Emulator Android · Browser control surface · WebRTC gateway integration</footer>
    </main>
  );
}
