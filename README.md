# Android APK Emulator Regression

A central, reusable Android APK build and emulator test runner. It accepts app projects from other GitHub repositories and retains screenshots, UI hierarchy, recordings, APKs, and logs as run artifacts.

## Test any Android app

Open **Actions → Android APK Emulator Regression → Run workflow** and provide:

- `source_repository`: GitHub owner/repo
- `source_ref`: branch, tag, or commit SHA
- `gradle_module`: application module (usually `app`)
- `build_variant`: usually `debug`
- `application_id`: optional expected package ID; leave blank to auto-detect it from the built APK
- `test_share_intent` / `test_view_intent`: enable only when supported by the app
- `capture_ui`: capture screenshots, UI hierarchy XML, and a short screen recording (default on)
- `emulator_api_level`: Android emulator API level (default 35)
- `emulator_profile`: emulator hardware profile (default `pixel_2`)
- `run_instrumentation_tests`: optionally run `connected<Variant>AndroidTest` on the booted emulator (default off)
- `runtime_permissions`: optional comma-separated permissions to grant before launch; notification permission is granted automatically when present

## What the runner verifies

1. Checks out the exact app source revision.
2. Runs the selected variant's JVM unit tests and APK assembly.
3. Finds APKs across flavor/build-type output folders, detects the actual package ID from the APK manifest (or checks it against the optional expected ID), and verifies APK signing.
4. Installs the APK on a configurable Android emulator and launches it.
5. Verifies that the app process is alive and its activity is the currently resumed foreground activity.
6. Optionally sends explicit `ACTION_SEND` and `ACTION_VIEW` intents and checks Android's activity launch result and foreground app.
7. Optionally runs app-authored instrumentation tests on the live emulator.
8. Captures PNG screenshots and UI hierarchy XML at launch, after intent tests, and at the end; records a short MP4 session.
9. Collects logcat and attempts to capture failure-state evidence even when the emulator script exits with an error.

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
```

Change the module, variant, package ID, emulator configuration, and intent checks to match each app. Enable instrumentation only when the project has a working connected Android test setup. Private source repositories need a checkout token with read access; the default workflow is configured for public repositories.

## Default app

Manual dispatch defaults to `FritzGilo69/android_video_downloader` at commit `4d4dac145803dd21ab2b85295cdda361b4b18573`. This is only a starting example; any compatible Android Gradle repository can be selected.

## Known limitations

This is a hosted, headless emulator runner with downloadable visual evidence, **not a live interactive remote desktop**. You cannot currently click or type into the emulator in real time from the GitHub Actions page. Screenshots and recordings show what the app rendered during the run.

The runner grants notification permission when the app declares it and can grant additional explicitly supplied runtime permissions. The baseline does not automatically understand every app's business logic. Permissions, network/API flows, authentication, purchases, media playback/downloads, notifications, background execution, persistence, accessibility, and device-specific behavior need app-specific instrumentation/UI tests and controlled test data. The default build environment uses Java 17 and Gradle 8.9; projects with different toolchain requirements may need corresponding workflow changes.

Each run uploads the built APK and emulator evidence, including available logs and failure screenshots.
