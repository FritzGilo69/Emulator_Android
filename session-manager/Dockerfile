# Google API 30 emulator image. Override with a newer emu-docker-generated
# base when testing newer Android API levels.
ARG EMULATOR_BASE_IMAGE=us-docker.pkg.dev/android-emulator-268719/images/30-google-x64-no-metrics:30.1.2
FROM ${EMULATOR_BASE_IMAGE}

USER root
ARG GOOGLE_EMULATOR_SCRIPTS_REF=0aa7b0dc0556a8fa1827bf5c8a2f2a04e5301fb6
ARG PYTHON_STANDALONE_RELEASE=20241219
ARG PYTHON_STANDALONE_ARCHIVE=cpython-3.12.8+20241219-x86_64-unknown-linux-gnu-install_only.tar.gz

# The published emulator base image is based on end-of-life Debian Stretch.
# Its APT repositories return 404, so do not attempt apt-get or add PPAs.
# Use a portable CPython build targeting glibc 2.17 instead.
ADD https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_STANDALONE_RELEASE}/${PYTHON_STANDALONE_ARCHIVE} /tmp/python-standalone.tar.gz
RUN mkdir -p /opt/python \
    && tar -xzf /tmp/python-standalone.tar.gz -C /opt/python --strip-components=1 \
    && rm /tmp/python-standalone.tar.gz \
    && PYTHON_BIN="/opt/python/bin/python3.12" \
    && test -x "$PYTHON_BIN" \
    && "$PYTHON_BIN" --version \
    && "$PYTHON_BIN" -m venv /opt/emulator-gateway-venv

# Fetch the upstream source archive at an immutable commit; no git/apt packages
# are needed in the legacy emulator image.
ADD https://github.com/google/android-emulator-container-scripts/archive/${GOOGLE_EMULATOR_SCRIPTS_REF}.tar.gz /tmp/google-emulator-scripts.tar.gz
RUN set -eux; \
    mkdir -p /tmp/google-emulator-container-scripts; \
    tar -xzf /tmp/google-emulator-scripts.tar.gz -C /tmp/google-emulator-container-scripts --strip-components=1; \
    RTC_PROTO="$(find /android/sdk -type f -name rtc_service_v2.proto -print -quit)"; \
    PROTO_ROOT="$(dirname "$RTC_PROTO")"; \
    CONTROLLER_PROTO="$(find /android/sdk -type f -name emulator_controller.proto -print -quit)"; \
    ICE_PROTO="$(find /android/sdk -type f -name ice_config.proto -print -quit)"; \
    if [ -z "$RTC_PROTO" ] || [ -z "$CONTROLLER_PROTO" ] || [ -z "$ICE_PROTO" ]; then \
      echo "Required emulator proto files were not found in /android/sdk."; \
      echo "rtc_service_v2.proto directory: ${PROTO_ROOT:-MISSING}"; \
      echo "emulator_controller.proto: ${CONTROLLER_PROTO:-MISSING}"; \
      echo "ice_config.proto: ${ICE_PROTO:-MISSING}"; \
      find /android/sdk -type f -name '*.proto' -print | head -100; \
      exit 1; \
    fi; \
    BAZEL_ROOT=/tmp/aemu-source; \
    mkdir -p "$BAZEL_ROOT/hardware/google/aemu/protos/services/emulator-controller" "$BAZEL_ROOT/hardware/google/aemu/protos/services/webrtc"; \
    cp "$CONTROLLER_PROTO" "$BAZEL_ROOT/hardware/google/aemu/protos/services/emulator-controller/emulator_controller.proto"; \
    cp "$RTC_PROTO" "$BAZEL_ROOT/hardware/google/aemu/protos/services/webrtc/rtc_service_v2.proto"; \
    cp "$ICE_PROTO" "$BAZEL_ROOT/hardware/google/aemu/protos/services/webrtc/ice_config.proto"; \
    BAZEL_ROOT="$BAZEL_ROOT" /opt/emulator-gateway-venv/bin/pip install --no-cache-dir /tmp/google-emulator-container-scripts/gateway; \
    rm -rf /tmp/google-emulator-container-scripts /tmp/google-emulator-scripts.tar.gz /tmp/aemu-source; \
    /opt/emulator-gateway-venv/bin/videobridge-gateway --help >/dev/null

COPY session-manager/patches/enable-ice-servers.py /tmp/enable-ice-servers.py
RUN /opt/emulator-gateway-venv/bin/python /tmp/enable-ice-servers.py \
    && rm -f /tmp/enable-ice-servers.py \
    && /opt/emulator-gateway-venv/bin/videobridge-gateway --help >/dev/null

# Fail the build if the selected Google base lacks the expected emulator tools.
RUN test -x /android/sdk/launch-emulator.sh \
    && test -x /android/sdk/emulator/emulator \
    && test -x /android/sdk/platform-tools/adb

COPY session-manager/start-emulator-webrtc.sh /android/sdk/start-emulator-webrtc.sh
RUN chmod 0755 /android/sdk/start-emulator-webrtc.sh

EXPOSE 8080
ENTRYPOINT ["/android/sdk/start-emulator-webrtc.sh"]
