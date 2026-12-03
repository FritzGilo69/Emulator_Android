# Secure browser gateway deployment (reference configuration)

This repository's browser UI is a client, not an emulator gateway. The Google gateway speaks the Android Emulator gRPC/WebRTC protocol; it must run beside the emulator on a private host/network. Do not publish the emulator gRPC port or the gateway's unauthenticated port directly.

## Reference topology

```
Browser
  | HTTPS + secure session cookie (same origin)
  v
Nginx :443  -- auth_request --> OAuth2 Proxy :4180
  | authenticated REST + WebSocket upgrade
  v
Google Emulator WebRTC Gateway :8080 (127.0.0.1 only)
  |
  | private gRPC
  v
Android Emulator
```

1. Build the browser app with `cd web && npm ci && npm run build`.
2. Serve `web/dist` from the Nginx document root.
3. Run the Google `android-emulator-container-scripts` gateway on the same host/network namespace as the emulator. Bind it to loopback (or a private container network), not a public interface.
4. Deploy OAuth2 Proxy with a real identity provider and configure its cookie secret, provider credentials, allowed email/domain/group policy, reverse-proxy mode, and secure cookie settings. Keep its listener on loopback.
5. Copy `nginx-emulator.conf.example` into the Nginx configuration, replace the hostname/certificate paths, and validate with `nginx -t` before reload.
6. Keep emulator gRPC and gateway ports blocked at the host firewall/security group. Only expose HTTPS; configure WebRTC UDP/TURN separately according to the gateway's ICE configuration.

## Security properties and limits

- The UI and gateway share one HTTPS origin. Browsers automatically attach the OAuth2 Proxy session cookie to same-origin WebSocket handshakes; the gateway REST and signaling routes both pass through Nginx `auth_request`.
- WebSocket signaling rejects missing or unexpected Origin headers. State-changing REST methods (`POST`, `PUT`, `PATCH`, `DELETE`) also require the exact allowed Origin. The example allows only `https://emulator.example.com`; change this exact value when changing the hostname.
- No long-lived bearer token is stored in local storage or placed in a WebSocket URL.
- OAuth2 Proxy is an external dependency. This example does not create user accounts, issue credentials, or configure your identity provider.
- This is a single-gateway reference, not multi-tenant isolation. Do not let untrusted users share one emulator. A production multi-user service still needs a control plane that allocates one emulator/gateway per authorized user/session, enforces ownership on every REST/WS request, expires sessions, limits concurrent sessions, and tears down resources on logout/timeout.
- WebRTC media flows peer-to-peer over ICE after signaling. A reverse proxy for HTTPS/WebSocket does not secure or relay the media path by itself. Configure TURN, firewall rules, and network policy for your deployment.
- Nginx's `auth_request` validates the session at handshake/request time. Long-lived WebSocket sessions are not automatically terminated when a cookie expires or an account is revoked. For strict revocation, add a session-aware WebSocket gateway that checks expiry/revocation and closes active sockets, or enforce short maximum connection lifetimes and reconnect.
- The app's optional REST bearer token field is for gateways that explicitly support bearer auth on REST. The upstream WebRTC package does not add that header to WebSocket signaling; the same-origin cookie pattern above secures the handshake.

## Validation checklist

- [ ] `nginx -t` succeeds.
- [ ] Unauthenticated browser requests to `/api/v1/emulator/status` receive 401/redirect.
- [ ] Authenticated REST requests succeed; invalid/expired cookies fail.
- [ ] WebSocket handshake without a session cookie fails.
- [ ] WebSocket handshake with a valid session and exact allowed Origin succeeds.
- [ ] WebSocket handshake from a different Origin receives 403.
- [ ] The emulator gRPC port and gateway :8080 are unreachable from outside the private host/network.
- [ ] A real browser can negotiate WebRTC and stream/control a test emulator.
- [ ] Session expiry/revocation behavior is tested, including already-open WebSockets.
- [ ] Multi-user deployment has per-user emulator isolation before enabling external users.

This configuration is a deployment template, not a claim that a gateway is already running or that the browser-to-emulator path has been end-to-end tested.
