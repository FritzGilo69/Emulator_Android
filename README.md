# Android APK Emulator Regression

A central, reusable Android APK build and emulator test runner. It accepts app projects from other GitHub repositories and retains screenshots, UI hierarchy, recordings, APKs, and logs as run artifacts.

## Test any Android app

Open **Actions → Android APK Emulator Regression → Run workflow** and provide:

- `source_repository`: GitHub owner/repo
- `source_ref`: branch, tag, or commit SHA (manual default: `main`)
- `gradle_module`: application module (usually `app`)
- `build_variant`: usually `debug`
- `application_id`: optional expected package ID; leave blank to auto-detect it from the built APK
- `test_share_intent` / `test_view_intent`: enable only when supported by the app
- `capture_ui`: capture screenshots, UI hierarchy XML, and a short screen recording (default on)
- `emulator_api_level`: Android emulator API level (default 35)
- `emulator_profile`: emulator hardware profile (default `pixel_2`)
- `run_instrumentation_tests`: optionally run `connected<Variant>AndroidTest` on the booted emulator (default off)
- `runtime_permissions`: optional comma-separated permissions to grant before launch; notification permission is granted automatically when present
- `expected_ui_text`: optional comma-separated UI text tokens that must appear in the launch hierarchy XML; useful for catching blank or incorrect screens

## What the runner verifies

1. Checks out the exact app source revision.
2. Runs the selected variant's JVM unit tests and APK assembly.
3. Finds APKs across flavor/build-type output folders, detects the actual package ID from the APK manifest (or checks it against the optional expected ID), and verifies every matching APK signature.
4. Installs a single APK with `adb install` or a split APK set with `adb install-multiple`.
5. Verifies that the app process is alive and its activity is the currently resumed foreground activity.
6. When UI capture is enabled, verifies optional expected launch text and checks that the tested share/view URLs appear in the resulting UI hierarchy.
7. Optionally sends explicit `ACTION_SEND` and `ACTION_VIEW` intents and checks Android's activity launch result and foreground app.
8. Optionally runs app-authored instrumentation tests on the live emulator.
9. Captures PNG screenshots and UI hierarchy XML at launch, after intent tests, and at the end; records a short MP4 session.
10. Collects logcat, checks the Android crash buffer for app-specific fatal exceptions, and attempts to capture failure-state evidence even when the emulator script exits with an error.

Artifacts are uploaded even when a test fails. Look in the workflow run's **Artifacts** section for the APK and `emulator-evidence` bundle.

## Automatically call this from each Android app repository

Add a caller workflow to an app repository so commits trigger the central emulator:

```yaml
name: Central Android emulator test
on:
  push:
    branches: [main]
  workflow_dispatch:

jobs:
  emulator:
    uses: FritzGilo69/Emulator_Android/.github/workflows/android-emulator-regression.yml@main
    with:
      source_repository: ${{ github.repository }}
      source_ref: ${{ github.sha }}
      gradle_module: app
      build_variant: debug
      application_id: com.example.yourapp
      test_share_intent: false
      test_view_intent: false
      capture_ui: true
      emulator_api_level: 35
      emulator_profile: pixel_2
      run_instrumentation_tests: false
      expected_ui_text: "Welcome,Sign in" # optional launch-screen assertions
```

Change the module, variant, package ID, emulator configuration, and intent checks to match each app. Enable instrumentation only when the project has a working connected Android test setup. For private source repositories, pass a read-only token as the reusable workflow secret `source_repo_token` (for example, `secrets: source_repo_token: ${{ secrets.REPOSITORY_READ_TOKEN }}`). For a manual run, configure the repository secret `repository_read_token`; never paste a token into a workflow input. The workflow now selects only APKs from the requested variant path and fails rather than mixing outputs from unrelated variants. Instrumentation tests run after install/permission setup and before the launch/intent smoke checks.

## Default app

Manual dispatch defaults to `FritzGilo69/android_video_downloader` at commit `4d4dac145803dd21ab2b85295cdda361b4b18573`. This is only a starting example; any compatible Android Gradle repository can be selected.

## Emulator self-test CI

The combined container validation workflow also runs a repository-owned Android smoke APK, not just a Docker health check. It is triggered by emulator/container or smoke-app changes, pull requests, manual dispatch, and a weekly schedule. It builds a minimal APK, boots the restricted Android + WebRTC container with KVM, installs the APK through ADB inside that container, launches its activity, verifies the process and foreground activity, captures a screenshot and UI hierarchy, and uploads container logs and runtime evidence even on failure. The smoke APK source is under `tests/android-smoke/`.

This validates the real container's Android boot and basic APK install/launch/UI path. It does not yet claim browser WebRTC media, remote input, audio, GPS, TURN traversal, or production session-manager upload-route coverage; those remain separate integration tests.

## Run an APK in a visible emulator window

For hands-on testing on a workstation with the Android SDK installed, use the local launcher:

```bash
# Ensure ANDROID_HOME (or ANDROID_SDK_ROOT) is set and SDK tools are on PATH.
# Install the Google APIs image and Build-Tools if they are not already installed:
sdkmanager "platform-tools" "emulator" "build-tools;35.0.0" "system-images;android-35;google_apis;x86_64"

bash scripts/run-emulator.sh --api 35 app/build/outputs/apk/debug/app-debug.apk
```

The launcher creates the AVD if needed, verifies that an existing AVD matches the requested API level, selects the numerically newest installed Build-Tools version, opens the normal visible Android Emulator window (it does not use `-no-window`), waits for Android boot, validates package IDs, installs either one APK or a same-package split APK set, launches the app, and leaves the emulator running for manual interaction. If boot fails or times out, it terminates the emulator process instead of leaving it running. You can use the emulator's normal mouse/touch, keyboard, navigation, and extended device controls. Use `--avd NAME` to select an existing AVD, `--device pixel_6` (or another installed Android device profile) when creating a new AVD, and `--port 5556` to run another instance alongside an emulator on port 5554. Set `EMULATOR_BOOT_TIMEOUT` to change the default 300-second boot timeout.

This local visible mode requires a desktop session and a host capable of running the Android Emulator. It is separate from the GitHub-hosted headless regression workflow; hosted Actions runners do not expose a desktop window to the Actions page.

## Authenticated visual-evidence API

For a running owner session, the session manager exposes two read-only control
routes (both require the same `x-authenticated-user` identity as session
creation):

- `GET /control/sessions/{sessionId}/screenshot` returns a PNG screenshot
  (maximum 6 MiB).
- `GET /control/sessions/{sessionId}/ui-hierarchy` returns the Android
  UIAutomator hierarchy XML (maximum 1 MiB).

The manager runs ADB inside the owned emulator container, validates the PNG
signature and XML hierarchy, and returns `Cache-Control: no-store`. A caller
must never accept a session ID from a different owner. These routes are used
by TagAI's screenshot-driven visual QA action.

## Browser-based remote screen

The browser client integrates Google's Android Emulator WebRTC client for live screen streaming and remote touch, mouse, keyboard, hardware-button, audio, and mock-GPS controls. The combined container image starts the Android Emulator and WebRTC gateway together. The local launcher remains available for a normal visible desktop emulator window. See [Google's WebRTC container architecture](https://github.com/google/android-emulator-container-scripts) and [browser client](https://github.com/google/android-emulator-webrtc).

The remote runtime is implemented, and CI has successfully built the combined image and booted Android under the session manager's restricted Docker security profile with /dev/kvm explicitly mapped. The gateway reports booted=true. The isolated-session UI also supports uploading a single APK (up to 256 MiB), installing it with adb install -r, and launching it by Android package name through a validated adb shell monkey command. Split APK sets are not yet supported by this browser uploader. Upload limits and package-name validation have unit coverage, but real APK install-and-launch still needs a deployed E2E test. Container boot success does not prove end-to-end browser WebRTC media, remote input, audio, or GPS behavior; those require a deployed browser session with reachable ICE/TURN connectivity.

Do not expose Google's sample gateway directly: its sample implementation is not a production security boundary. The UI's bearer token applies to REST requests only; the upstream WebRTC client does not attach it to WebSocket signaling. The deployed Nginx/OAuth2 Proxy and session-manager path therefore relies on the authenticated same-origin session and the manager's ownership check for both HTTP and WebSocket routes. Keep strict origin allowlists, TLS, per-session emulator isolation, short-lived sessions, rate limits, and network isolation. Never expose the emulator's native gRPC endpoint directly to an untrusted network.

## Secure browser gateway deployment

A same-origin Nginx + OAuth2 Proxy configuration and a per-user Docker session manager are provided in [`deploy/`](deploy/README.md) and [`session-manager/`](session-manager/). The manager creates a separate emulator container and bridge network for each authenticated owner, routes that owner's HTTP/WebSocket traffic to its gateway, enforces ownership, and expires sessions. An included Dockerfile builds a combined Android Emulator + Google WebRTC gateway image; its default base is API 30, and newer API bases can be built with Google's `emu-docker` tooling. Docker access is highly privileged; deploy on a dedicated emulator host with rootless Docker or VM isolation. The automated runtime smoke test verifies Android boot, gateway readiness, and installation/launch/UI capture of a repository smoke APK under restricted Docker settings. The browser APK upload/install endpoint is implemented, but APK installation and launch have not yet been exercised in a deployed session.

## Known limitations

The GitHub Actions regression workflow remains a hosted, headless runner with downloadable visual evidence, **not a live interactive remote desktop**. The local launcher provides a visible, interactive emulator window on a workstation. The browser client includes controls for creating and stopping isolated sessions, but still needs the session manager, a compatible emulator/WebRTC container image, OAuth2 Proxy, and Nginx deployed as documented in `deploy/README.md`. The hosted runtime smoke test requires a runner exposing /dev/kvm and maps that device into the container; production session containers require SESSION_ENABLE_KVM=true and host KVM access for the configured x86_64 image. You cannot currently click or type into the emulator in real time from the GitHub Actions page. Screenshots and recordings show what the app rendered during the run.

The runner grants notification permission when the app declares it and can grant additional explicitly supplied runtime permissions. The baseline does not automatically understand every app's business logic. Permissions, network/API flows, authentication, purchases, media playback/downloads, notifications, background execution, persistence, accessibility, and device-specific behavior need app-specific instrumentation/UI tests and controlled test data. The default build environment uses Java 17 and Gradle 8.9; projects with different toolchain requirements may need corresponding workflow changes.

Each run uploads the built APK and emulator evidence, including available logs and failure screenshots.
