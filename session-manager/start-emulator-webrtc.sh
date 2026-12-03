#!/usr/bin/env bash
set -Eeuo pipefail

EMULATOR_PID=""
GATEWAY_PID=""

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  [[ -z "$GATEWAY_PID" ]] || kill "$GATEWAY_PID" 2>/dev/null || true
  [[ -z "$EMULATOR_PID" ]] || kill "$EMULATOR_PID" 2>/dev/null || true
  [[ -z "$GATEWAY_PID" ]] || wait "$GATEWAY_PID" 2>/dev/null || true
  [[ -z "$EMULATOR_PID" ]] || wait "$EMULATOR_PID" 2>/dev/null || true
  exit "$status"
}
trap cleanup EXIT INT TERM

# Google's generated launcher uses paths relative to /android/sdk.
cd /android/sdk
for required in ./launch-emulator.sh ./emulator/emulator ./platform-tools/adb; do
  [[ -x "$required" ]] || {
    echo "Required Google emulator binary is missing or not executable: $required" >&2
    exit 127
  }
done
[[ -x /opt/emulator-gateway-venv/bin/videobridge-gateway ]] || {
  echo "Google WebRTC gateway is not installed in the image" >&2
  exit 127
}

# The Google base image launcher configures AVD storage, audio, ADB, and
# starts the emulator with its native gRPC RTC service on port 8554.
./launch-emulator.sh "$@" &
EMULATOR_PID=$!

DISCOVERY_DIR="/root/.android/avd/running"
BOOT_TIMEOUT="${EMULATOR_BOOT_TIMEOUT:-300}"
[[ "$BOOT_TIMEOUT" =~ ^[0-9]+$ ]] && ((BOOT_TIMEOUT >= 30 && BOOT_TIMEOUT <= 1800)) || {
  echo "EMULATOR_BOOT_TIMEOUT must be 30-1800 seconds" >&2
  exit 2
}
deadline=$((SECONDS + BOOT_TIMEOUT))
discovery_file=""

while ((SECONDS < deadline)); do
  for candidate in "$DISCOVERY_DIR"/pid_*.ini; do
    [[ -s "$candidate" ]] || continue
    if grep -Eq '^grpc\.port=[0-9]+' "$candidate"; then
      discovery_file="$candidate"
      break
    fi
  done
  [[ -n "$discovery_file" ]] && break
  kill -0 "$EMULATOR_PID" 2>/dev/null || {
    echo "Android Emulator exited before publishing its gRPC discovery file" >&2
    exit 1
  }
  sleep 1
done

[[ -n "$discovery_file" ]] || {
  echo "Timed out waiting for Android Emulator gRPC discovery file in $DISCOVERY_DIR" >&2
  exit 1
}

echo "Starting Google WebRTC gateway using $discovery_file"
/opt/emulator-gateway-venv/bin/videobridge-gateway \
  --port=8080 \
  --discovery_file="$discovery_file" &
GATEWAY_PID=$!

# The container is healthy only while both emulator and gateway processes live.
while kill -0 "$EMULATOR_PID" 2>/dev/null && kill -0 "$GATEWAY_PID" 2>/dev/null; do
  sleep 2
done

if ! kill -0 "$EMULATOR_PID" 2>/dev/null; then
  echo "Android Emulator process exited" >&2
else
  echo "WebRTC gateway process exited" >&2
fi
exit 1
