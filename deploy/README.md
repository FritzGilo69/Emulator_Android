# Secure browser gateway deployment (reference configuration)

This repository's browser UI is a client, not an emulator gateway. The Google gateway speaks the Android Emulator gRPC/WebRTC protocol; it must run beside the emulator on a private host/network. Do not publish the emulator gRPC port or the gateway's unauthenticated port directly.

## Reference topology

```
Browser
  | HTTPS + secure session cookie (same origin)
  v
Nginx :443  -- auth_request --> OAuth2 Proxy :4180
  | trusted user identity header
  v
Session manager :8090 (127.0.0.1 only; Docker control)
  | per-user container + dedicated bridge network
  v
Emulator + WebRTC gateway :8080 (container-private)
  |
  | private gRPC
  v
Android Emulator
```

1. Build the browser app with `cd web && npm ci && npm run build`.
2. Serve `web/dist` from the Nginx document root.
3. Run the Google `android-emulator-container-scripts` gateway on the same host/network namespace as the emulator. Bind it to loopback (or a private container network), not a public interface.
4. Deploy OAuth2 Proxy with a real identity provider and configure its cookie secret, provider credentials, allowed email/domain/group policy, `--reverse-proxy=true`, `--set-xauthrequest=true`, and secure cookie settings. The session manager relies on the authenticated `X-Auth-Request-Email` response header. Keep its listener on loopback.
5. Build the combined emulator/WebRTC image supplied in this repository:
   ```bash
   docker build -f session-manager/Dockerfile -t emulator-android/webrtc:local .
   ```
   The default base is Google's documented API 30 image. For a newer Android API, use Google's `emu-docker` tooling to create and build a newer emulator base (for example, API 35), then pass that image tag with `--build-arg EMULATOR_BASE_IMAGE=your-built-emulator-base:tag`. You can also use **Actions → Build Android emulator WebRTC image** to publish the combined image to GHCR; select the base image and tag, run the workflow, and set `SESSION_EMULATOR_IMAGE=ghcr.io/fritzgilo69/emulator-android-webrtc:<tag>`. Make the GHCR package public if the deployment host does not authenticate to GHCR. The included image launcher starts Google's Android Emulator launcher, waits for its gRPC discovery file, and starts Google's Python WebRTC gateway in the same container. The gateway listens on `0.0.0.0:8080` inside the private per-session network; the emulator gRPC service remains container-internal.
6. Run the session manager as a dedicated service with Docker CLI access, bound only to loopback. Start from the example environment:
   ```bash
   cp session-manager/.env.example session-manager/.env
   # Replace SESSION_OWNER_HMAC_SECRET with: openssl rand -hex 32
   # The example points to the image built in step 5; pin it by digest in production.
   chmod 600 session-manager/.env
   set -a
   source session-manager/.env
   set +a
   node session-manager/server.mjs
   ```
   The manager defaults to `127.0.0.1:8090`. Pin the base and gateway image by digest in production. `SESSION_ENABLE_KVM=true` passes `/dev/kvm` into each container. This is required to boot the configured x86_64 Android system image; the host must expose `/dev/kvm` (bare-metal KVM or nested virtualization). Without it, the emulator exits with an x86_64 hardware-acceleration error. Keep this enabled in production and verify the Docker service account can access the device. Set `SESSION_WEBRTC_ICE_SERVERS_JSON` to a JSON array of ICE server objects (for example, a reachable TURN server with `urls`, `username`, and `credential`). The included build-time patch makes Google's gateway pass the same ICE configuration to both the emulator and browser; the unmodified upstream demo hard-codes public STUN only. Browsers outside the Docker host/network generally cannot reach private container ICE candidates directly, so configure TURN and its UDP/TCP firewall rules. Protect credentials as secrets. A successful HTTPS/WebSocket connection alone does not prove the media path works. The Node process does not automatically load `.env`; export the variables as shown or configure a service manager EnvironmentFile.
7. Copy `nginx-emulator.conf.example` into the Nginx configuration, replace the hostname/certificate paths, and validate with `nginx -t` before reload.
8. Keep emulator gRPC and gateway ports blocked at the host firewall/security group. Only expose HTTPS; configure WebRTC UDP/TURN separately according to the gateway's ICE configuration.

## Install an APK into a browser session

After creating an isolated session, the browser UI accepts one APK file up to 256 MiB. The authenticated endpoint is `POST /control/sessions/{session-id}/apk` with the APK bytes as the request body and content type `application/vnd.android.package-archive` (or `application/octet-stream`). The session manager checks the authenticated owner, streams the file through a size-limited temporary file, copies it into that session's container, runs `adb install -r`, and removes both temporary copies. It does not accept a client-supplied path or shell command. Split APK sets are currently supported by the local launcher and CI workflow, but not by this browser upload control. After installation, enter the app's Android package name in the browser panel and use Launch installed app; package names are strictly validated before they are passed to ADB. Treat APKs as untrusted code and run the service on an isolated host with egress controls.

## Security properties and limits

- The UI and gateway share one HTTPS origin. Browsers automatically attach the OAuth2 Proxy session cookie to same-origin WebSocket handshakes; the gateway REST and signaling routes both pass through Nginx `auth_request`.
- WebSocket signaling rejects missing or unexpected Origin headers. State-changing REST methods (`POST`, `PUT`, `PATCH`, `DELETE`) also require the exact allowed Origin. The example allows only `https://emulator.example.com`; change this exact value when changing the hostname.
- No long-lived bearer token is stored in local storage or placed in a WebSocket URL.
- OAuth2 Proxy is an external dependency. This example does not create user accounts, issue credentials, or configure your identity provider.
- The session manager provisions one Docker container and one dedicated Docker bridge network per authenticated owner, enforces owner checks on REST and WebSocket proxy requests, caps total sessions, and stops expired containers. Only one active session is returned per owner. Containers use resource limits, dropped Linux capabilities, `no-new-privileges`, and loopback-only published gateway ports. This is a useful isolation boundary, not a substitute for dedicated VMs or a hardened multi-tenant orchestration platform.
- The session manager controls Docker. Access to a conventional rootful Docker socket is effectively host-root access. Run it only on a dedicated emulator host, preferably with rootless Docker or a tightly isolated VM, and never expose its port. Anyone who can bypass Nginx and reach it could spoof the trusted identity header.
- Per-session bridge networks isolate containers from one another at the Docker network layer, but they are not a complete egress firewall. Apply host firewall policy, pin trusted images, and consider a dedicated VM per tenant for hostile APKs.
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
- [ ] Two different authenticated users receive different session IDs, containers, networks, and gateway ports.
- [ ] A user cannot proxy to another user's session over HTTP or WebSocket.
- [ ] Session expiry removes both the container and its dedicated network.
- [ ] The Docker daemon is rootless or isolated on a dedicated emulator host/VM.

This configuration is a deployment template, not a claim that a gateway is already running or that the browser-to-emulator path has been end-to-end tested.
