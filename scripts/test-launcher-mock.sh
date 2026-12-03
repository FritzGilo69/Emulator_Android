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
echo "package: name='com.example.mock' versionCode='1' versionName='1'"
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
  printf '%s\\n' "$*" > "$MOCK_AVDMANAGER_LOG"
  exit 0
fi
echo "Unexpected avdmanager invocation: $*" >&2
exit 2
AVDMANAGER
chmod +x "$BIN/emulator" "$BIN/adb" "$BIN/avdmanager"

APK="$TMP_DIR/mock.apk"
printf 'mock apk bytes' > "$APK"
export ANDROID_HOME="$SDK" ANDROID_SDK_ROOT="$SDK" ANDROID_AVD_HOME="$AVD_HOME" PATH="$BIN:$PATH"
export MOCK_EMULATOR_PID_FILE="$TMP_DIR/emulator.pid" MOCK_AVDMANAGER_LOG="$TMP_DIR/avdmanager.log"

# Full mocked happy path: AVD reuse, numeric Build-Tools selection, boot, install, launch.
MOCK_BOOTED=1 bash "$ROOT_DIR/scripts/run-emulator.sh" --avd Mock_API_35 "$APK" > "$TMP_DIR/happy.log" 2>&1
grep -Fq 'Launching com.example.mock' "$TMP_DIR/happy.log"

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
