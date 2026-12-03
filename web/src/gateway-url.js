const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function validateGatewayUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value).trim());
  } catch {
    return { ok: false, error: "Enter a valid gateway URL." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Gateway URL must use HTTP or HTTPS." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Do not put credentials in the gateway URL." };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: "Gateway URL must not contain a query string or fragment." };
  }
  if (!LOCAL_HOSTS.has(parsed.hostname) && parsed.protocol !== "https:") {
    return { ok: false, error: "Remote gateways must use HTTPS." };
  }

  return { ok: true, url: parsed.toString().replace(/\\/+$/, "") };
}
