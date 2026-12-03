#!/usr/bin/env bash
set -Eeuo pipefail
usage() {
  cat <<'USAGE'
Usage: scripts/run-emulator.sh [--api LEVEL] [--avd NAME] [--device PROFILE] [--port PORT] APK [SPLIT_APK ...]
Starts a visible Android Emulator, installs APK(s), launches the app, and keeps the device running.
Requires Android SDK emulator, adb, avdmanager, build-tools/aapt, and a Google APIs x86_64 system image.
Set ANDROID_HOME or ANDROID_SDK_ROOT.
USAGE
}
API_LEVEL=35
AVD_NAME=Emulator_Android_API_35
DEVICE_PROFILE=pixel_2
PORT=5554
APK_FILES=()
while (($#)); do
  case "$1" in
    --api) (($# >= 2)) || { echo "Missing --api value" >&2; exit 2; }; API_LEVEL="$2"; shift 2 ;;
    --avd) (($# >= 2)) || { echo "Missing --avd value" >&2; exit 2; }; AVD_NAME="$2"; shift 2 ;;
    --device) (($# >= 2)) || { echo "Missing --device value" >&2; exit 2; }; DEVICE_PROFILE="$2"; shift 2 ;;
    --port) (($# >= 2)) || { echo "Missing --port value" >&2; exit 2; }; PORT="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    --) shift; APK_FILES+=("$@"); break ;;
    -*) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
    *) APK_FILES+=("$1"); shift ;;
  esac
done
((${#APK_FILES[@]} > 0)) || { usage >&2; exit 2; }
[[ "$API_LEVEL" =~ ^[0-9]+$ ]] && ((API_LEVEL >= 23 && API_LEVEL <= 100)) || { echo "Invalid API level: $API_LEVEL" >&2; exit 2; }
[[ "$PORT" =~ ^[0-9]+$ ]] && ((PORT >= 5554 && PORT <= 5682 && PORT % 2 == 0)) || { echo "Port must be even, 5554-5682." >&2; exit 2; }
BOOT_TIMEOUT="${EMULATOR_BOOT_TIMEOUT:-300}"
[[ "$BOOT_TIMEOUT" =~ ^[0-9]+$ ]] && ((BOOT_TIMEOUT >= 1 && BOOT_TIMEOUT <= 3600)) || { echo "EMULATOR_BOOT_TIMEOUT must be an integer from 1 to 3600 seconds." >&2; exit 2; }
for apk in "${APK_FILES[@]}"; do [[ -s "$apk" ]] || { echo "APK missing or empty: $apk" >&2; exit 2; }; done
SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
[[ -n "$SDK_ROOT" ]] || { echo "Set ANDROID_HOME or ANDROID_SDK_ROOT." >&2; exit 2; }
export ANDROID_HOME="$SDK_ROOT" ANDROID_SDK_ROOT="$SDK_ROOT"
for tool in emulator adb avdmanager; do command -v "$tool" >/dev/null 2>&1 || { echo "Android SDK tool not found on PATH: $tool" >&2; exit 2; }; done
version_gt() {
  local IFS=. left right i
  local -a a b
  read -r -a a <<< "$1"
  read -r -a b <<< "$2"
  for ((i=0; i<${#a[@]} || i<${#b[@]}; i++)); do
    left="${a[i]:-0}"; right="${b[i]:-0}"
    [[ "$left" =~ ^[0-9]+$ && "$right" =~ ^[0-9]+$ ]] || continue
    ((10#$left > 10#$right)) && return 0
    ((10#$left < 10#$right)) && return 1
  done
  return 1
}
BUILD_TOOLS_DIR=""
for build_tools_path in "$SDK_ROOT"/build-tools/*; do
  [[ -d "$build_tools_path" ]] || continue
  candidate="${build_tools_path##*/}"
  if [[ -z "$BUILD_TOOLS_DIR" ]] || version_gt "$candidate" "$BUILD_TOOLS_DIR"; then BUILD_TOOLS_DIR="$candidate"; fi
done
AAPT="$SDK_ROOT/build-tools/$BUILD_TOOLS_DIR/aapt"
[[ -x "$AAPT" ]] || { echo "Install Android SDK Build-Tools (aapt missing)." >&2; exit 2; }
APP_ID=""
for apk in "${APK_FILES[@]}"; do
  package_id="$("$AAPT" dump badging "$apk" | awk -F"'" '/^package:/ && !found {print $2; found=1}')"
  [[ -n "$package_id" ]] || { echo "Cannot read package ID from $apk" >&2; exit 2; }
  if [[ -z "$APP_ID" ]]; then APP_ID="$package_id"
  elif [[ "$APP_ID" != "$package_id" ]]; then echo "Split APK package mismatch: $apk" >&2; exit 2
  fi
done
SYSTEM_IMAGE="system-images;android-$API_LEVEL;google_apis;x86_64"
AVD_LIST="$(emulator -list-avds)"
if ! grep -Fxq "$AVD_NAME" <<< "$AVD_LIST"; then
  [[ -d "$SDK_ROOT/system-images/android-$API_LEVEL/google_apis/x86_64" ]] || { echo "Missing $SYSTEM_IMAGE. Install with: sdkmanager \"$SYSTEM_IMAGE\"" >&2; exit 2; }
  printf 'no\n' | avdmanager create avd --name "$AVD_NAME" --package "$SYSTEM_IMAGE" --device "$DEVICE_PROFILE"
else
  AVD_HOME="${ANDROID_AVD_HOME:-$HOME/.android/avd}"
  AVD_CONFIG="$AVD_HOME/$AVD_NAME.avd/config.ini"
  [[ -s "$AVD_CONFIG" ]] || { echo "Cannot validate existing AVD configuration: $AVD_CONFIG" >&2; exit 2; }
  grep -Eq "image\\.sysdir\\.1=.*android-$API_LEVEL/" "$AVD_CONFIG" || {
    echo "AVD '$AVD_NAME' is not configured for API $API_LEVEL. Choose another --avd name or remove/recreate this AVD." >&2
    exit 2
  }
fi
SERIAL="emulator-$PORT"
DEVICE_LIST="$(adb devices)"
if grep -Fxq "$SERIAL" < <(awk 'NR>1 {print $1}' <<< "$DEVICE_LIST"); then echo "$SERIAL already exists; choose another --port." >&2; exit 2; fi
echo "Starting visible emulator $AVD_NAME ($SERIAL)..."
emulator -avd "$AVD_NAME" -port "$PORT" -gpu auto -no-snapshot -no-boot-anim &
EMULATOR_PID=$!
cleanup() {
  if kill -0 "$EMULATOR_PID" 2>/dev/null; then
    echo "Stopping emulator..."
    adb -s "$SERIAL" emu kill >/dev/null 2>&1 || kill "$EMULATOR_PID" 2>/dev/null || true
    wait "$EMULATOR_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
deadline=$((SECONDS + BOOT_TIMEOUT))
until adb -s "$SERIAL" get-state >/dev/null 2>&1; do
  kill -0 "$EMULATOR_PID" 2>/dev/null || { echo "Emulator exited before ADB connected." >&2; exit 1; }
  ((SECONDS < deadline)) || { echo "Timed out waiting for ADB." >&2; exit 1; }
  sleep 2
done
until [[ "$(adb -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; do
  kill -0 "$EMULATOR_PID" 2>/dev/null || { echo "Emulator exited during boot." >&2; exit 1; }
  ((SECONDS < deadline)) || { echo "Timed out waiting for Android boot." >&2; exit 1; }
  sleep 2
done
if ((${#APK_FILES[@]} == 1)); then adb -s "$SERIAL" install -r "${APK_FILES[0]}"
else adb -s "$SERIAL" install-multiple -r "${APK_FILES[@]}"; fi
echo "Launching $APP_ID..."
adb -s "$SERIAL" shell monkey -p "$APP_ID" 1
echo "Ready. Interact with the visible emulator window. Close it or press Ctrl+C to stop."
wait "$EMULATOR_PID"
