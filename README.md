# Android APK Emulator Regression

This repository is the central Android APK test runner. It can build and simulate Android apps from other GitHub repositories, rather than being tied to one downloader app.

## Test any Android app

Open **Actions → Android APK Emulator Regression → Run workflow** and provide:
- `source_repository`: GitHub owner/repo
- `source_ref`: branch, tag, or commit SHA
- `gradle_module`: application module (usually `app`)
- `build_variant`: usually `debug`
- `application_id`: the app's Gradle `applicationId`
- Optional share/view intent checks, enabled only if the app supports those intents

The runner checks out that exact source revision, runs the matching JVM unit-test and APK assembly Gradle tasks, installs the APK on an Android 15 (API 35) Pixel 2 emulator, cold-launches it, verifies the process remains alive, optionally exercises share/view intents, and uploads the APK and logs.

## Automatically call this from each Android app repository

Add a caller workflow to an app repository so its commits can trigger the central emulator:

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
```

Change the module, variant, package ID, and optional intent checks to match each app. Private source repositories need a checkout token with read access; the default workflow is configured for public repositories.

## Default app

Manual dispatch defaults to `FritzGilo69/android_video_downloader` at commit `4d4dac145803dd21ab2b85295cdda361b4b18573`. This is only a default example; any compatible Android Gradle repository can be selected.

## What the baseline does not prove

This is a reusable smoke-test baseline, not a claim that every app feature is fully tested. It covers build/unit-test tasks, installation, cold launch, process survival, and optional intent routing. App-specific UI, permissions, networking, authentication, purchases, media extraction, notifications, background execution, persistence, and device compatibility require dedicated tests and controlled test data. Projects needing a different Java/Gradle/SDK setup may need workflow adjustments.

Each run uploads the APK and emulator evidence, including logs when a test fails.
