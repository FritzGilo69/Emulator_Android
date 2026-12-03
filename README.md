# Android Emulator Regression

This repository owns the isolated Android emulator test harness for [`FritzGilo69/android_video_downloader`](https://github.com/FritzGilo69/android_video_downloader).

## What it checks

- Builds the pinned downloader source and runs its JVM unit-test task.
- Boots an Android 15 (API 35) Pixel 2 virtual device.
- Installs the APK and verifies a cold launch.
- Exercises Android `ACTION_SEND` share-text and `ACTION_VIEW` URL handoff, checking that the URL appears in the app UI.
- Captures logcat and uploads the APK and emulator evidence even when a test fails.

## Run

Open **Actions → Android Emulator Regression → Run workflow**. Pushes to `main` also trigger the workflow.

## Updating the app under test

The workflow checks out a pinned downloader commit for reproducibility. Update the `ref` under **Checkout downloader under test** in `.github/workflows/android-emulator-regression.yml` whenever you want to test a newer app revision.

## Scope and limitations

This is an emulator smoke/regression harness, not a complete end-to-end validation of every downloader provider. The current checks do not prove successful third-party video extraction, every quality/audio option, trim accuracy, long-running background downloads, or physical-device compatibility. Add controlled test media and provider-specific test cases for those areas.
