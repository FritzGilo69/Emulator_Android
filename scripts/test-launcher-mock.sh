#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'status=$?; if ((status)); then cat "$TMP_DIR"/*.log 2>/dev/null || true; fi; rm -rf "$TMP_DIR"' EXIT
SDK="$TMP_DIR/sdk"
BIN="$TMP_DIR/bin"
AVD_HOME="$TMP_DIR/avds"
mkdir -p "$BIN" "$SDK/build-tools/9.0.0" "$SDK/build-tools/35.0.0" "$SDK/system-images/android-35/google_apis/x86_64" "$AVD_HOME/Mock_API_35.avd"
printf 'image.sysdir.1=system-images/android-35/google_apis/x86_64/\n' > "$AVD_HOME/Mock_API_35.avd/config.ini"
cat > "$SDK/build-tools/9.0.0/aapt" <<'AAPT'
#!/usr/bin/env bash
echo "package: name='wrong.lexical.version' versionCode='1' versionName='1'"
AAPT
cat > "$SDK/build-tools/35.0.0/aapt" <<'AAPT'
#!/usr/bin/env bash
if [[ "${3:-}" == *bad-split.apk ]]; then
  echo "package: name='com.example.other' versionCode='1' versionName='1'"
else
  echo "package: name='com.example.mock' versionCode='1' versionName='1'"
fi
AAPT
chmod +x "$SDK"/build-tools/*/aapt

cat > "$BIN/emulator" <<'EMULATOR'
#!/usr/bin/env bash
if [[ "${1:-}" == "-list-avds" ]]; then [[ "${MOCK_AVD_EXISTS:-1}" == "1" ]] && echo Mock_API_35; exit 0; fi
echo "$$" > "$MOCK_EMULATOR_PID_FILE"
trap 'exit 0' TERM INT
while true; do sleep 1; done
EMULATOR

cat > "$BIN/adb" <<'ADB'
#!/usr/bin/env bash
if [[ "${1:-}" == "devices" ]]; then
  printf 'List of devices attached\n'
  exit 0
fi
if [[ "${1:-}" == "-s" ]]; then shift 2; fi
printf '%s\n' "$*" >> "$MOCK_ADB_LOG"
case "${1:-} ${2:-}" in
  "get-state ")
    if [[ "${MOCK_BOOTED:-1}" == "1" ]]; then echo device; else exit 1; fi
    ;;
  "shell getprop")
    [[ "${MOCK_BOOTED:-1}" == "1" ]] || exit 1
    echo 1
    ;;
  "install -r"|"install-multiple -r")
    exit 0
    ;;
  "shell monkey")
    [[ -s "$MOCK_EMULATOR_PID_FILE" ]] && kill "$(cat "$MOCK_EMULATOR_PID_FILE")" 2>/dev/null || true
    ;;
  "emu kill")
    [[ -s "$MOCK_EMULATOR_PID_FILE" ]] && kill "$(cat "$MOCK_EMULATOR_PID_FILE")" 2>/dev/null || true
    ;;
  *)
    echo "Unexpected mocked adb invocation: $*" >&2
    exit 2
    ;;
esac
ADB
cat > "$BIN/avdmanager" <<'AVDMANAGER'
#!/usr/bin/env bash
if [[ "${1:-}" == "create" && "${2:-}" == "avd" ]]; then
  printf '%s\n' "$*" > "$MOCK_AVDMANAGER_LOG"
  exit 0
fi
echo "Unexpected avdmanager invocation: $*" >&2
exit 2
AVDMANAGER
chmod +x "$BIN/emulator" "$BIN/adb" "$BIN/avdmanager"

APK="$TMP_DIR/mock.apk"
printf 'mock apk bytes' > "$APK"
export ANDROID_HOME="$SDK" ANDROID_SDK_ROOT="$SDK" ANDROID_AVD_HOME="$AVD_HOME" PATH="$BIN:$PATH"
export MOCK_EMULATOR_PID_FILE="$TMP_DIR/emulator.pid" MOCK_AVDMANAGER_LOG="$TMP_DIR/avdmanager.log" MOCK_ADB_LOG="$TMP_DIR/adb.log"

# Full mocked happy path: AVD reuse, numeric Build-Tools selection, boot, install, launch.
MOCK_BOOTED=1 bash "$ROOT_DIR/scripts/run-emulator.sh" --avd Mock_API_35 "$APK" > "$TMP_DIR/happy.log" 2>&1
grep -Fq 'Launching com.example.mock' "$TMP_DIR/happy.log"
grep -Fq 'install -r' "$MOCK_ADB_LOG"

# Split APK sets must use install-multiple and mismatched package IDs must be rejected.
SPLIT_APK="$TMP_DIR/config.split.apk"
BAD_SPLIT="$TMP_DIR/bad-split.apk"
printf 'split apk bytes' > "$SPLIT_APK"
printf 'bad split bytes' > "$BAD_SPLIT"
MOCK_BOOTED=1 bash "$ROOT_DIR/scripts/run-emulator.sh" --avd Mock_API_35 "$APK" "$SPLIT_APK" > "$TMP_DIR/split.log" 2>&1
grep -Fq 'install-multiple -r' "$MOCK_ADB_LOG"
if bash "$ROOT_DIR/scripts/run-emulator.sh" --avd Mock_API_35 "$APK" "$BAD_SPLIT" > "$TMP_DIR/mismatch.log" 2>&1; then
  echo "Launcher unexpectedly accepted split APKs with different package IDs." >&2
  exit 1
fi
grep -Fq 'Split APK package mismatch' "$TMP_DIR/mismatch.log"

# Existing AVDs configured for another API level must be rejected.
printf 'image.sysdir.1=system-images/android-34/google_apis/x86_64/\n' > "$AVD_HOME/Mock_API_35.avd/config.ini"
if bash "$ROOT_DIR/scripts/run-emulator.sh" --avd Mock_API_35 "$APK" > "$TMP_DIR/avd-mismatch.log" 2>&1; then
  echo "Launcher unexpectedly reused an AVD with a mismatched API level." >&2
  exit 1
fi
grep -Fq 'is not configured for API 35' "$TMP_DIR/avd-mismatch.log"
printf 'image.sysdir.1=system-images/android-35/google_apis/x86_64/\n' > "$AVD_HOME/Mock_API_35.avd/config.ini"

# New AVD creation must honor the requested hardware profile.
MOCK_AVD_EXISTS=0 MOCK_BOOTED=1 bash "$ROOT_DIR/scripts/run-emulator.sh" --device pixel_6 --avd New_API_35 "$APK" > "$TMP_DIR/create.log" 2>&1
grep -Fq -- '--device pixel_6' "$MOCK_AVDMANAGER_LOG"

# Boot timeout must fail and its EXIT cleanup must terminate the emulator process.
MOCK_BOOTED=0 EMULATOR_BOOT_TIMEOUT=1 bash "$ROOT_DIR/scripts/run-emulator.sh" --avd Mock_API_35 "$APK" > "$TMP_DIR/timeout.log" 2>&1 && {
  echo "Launcher unexpectedly passed the boot-timeout test." >&2
  exit 1
}
if [[ -s "$MOCK_EMULATOR_PID_FILE" ]] && kill -0 "$(cat "$MOCK_EMULATOR_PID_FILE")" 2>/dev/null; then
  echo "Launcher leaked the emulator process after boot timeout." >&2
  exit 1
fi
grep -Fq 'Timed out waiting for ADB' "$TMP_DIR/timeout.log"
echo "Mock launcher lifecycle tests passed."
