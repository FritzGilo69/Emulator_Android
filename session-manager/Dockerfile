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
ADD https://android.googlesource.com/platform/tools/base/+/58e428712b25b184643e34e85fc8d62167b0bc10/emulator/proto/emulator_controller.proto?format=TEXT /tmp/emulator_controller.proto.b64
ADD https://android.googlesource.com/platform/tools/base/+/58e428712b25b184643e34e85fc8d62167b0bc10/emulator/proto/rtc_service_v2.proto?format=TEXT /tmp/rtc_service_v2.proto.b64
ADD https://android.googlesource.com/platform/tools/base/+/58e428712b25b184643e34e85fc8d62167b0bc10/emulator/proto/ice_config.proto?format=TEXT /tmp/ice_config.proto.b64
RUN set -eux; \
    mkdir -p /tmp/google-emulator-container-scripts; \
    tar -xzf /tmp/google-emulator-scripts.tar.gz -C /tmp/google-emulator-container-scripts --strip-components=1; \
    BAZEL_ROOT=/tmp/aemu-source; \
    mkdir -p "$BAZEL_ROOT/hardware/google/aemu/protos/services/emulator-controller" "$BAZEL_ROOT/hardware/google/aemu/protos/services/webrtc"; \
    base64 -d /tmp/emulator_controller.proto.b64 > "$BAZEL_ROOT/hardware/google/aemu/protos/services/emulator-controller/emulator_controller.proto"; \
    base64 -d /tmp/rtc_service_v2.proto.b64 > "$BAZEL_ROOT/hardware/google/aemu/protos/services/webrtc/rtc_service_v2.proto"; \
    base64 -d /tmp/ice_config.proto.b64 > "$BAZEL_ROOT/hardware/google/aemu/protos/services/webrtc/ice_config.proto"; \
    /opt/emulator-gateway-venv/bin/pip install --no-cache-dir setuptools grpcio-tools; \
    (cd /tmp/google-emulator-container-scripts/gateway && BAZEL_ROOT="$BAZEL_ROOT" /opt/emulator-gateway-venv/bin/python setup.py build_py); \
    BAZEL_ROOT="$BAZEL_ROOT" /opt/emulator-gateway-venv/bin/pip install --no-cache-dir /tmp/google-emulator-container-scripts/gateway; \
    rm -rf /tmp/google-emulator-container-scripts /tmp/google-emulator-scripts.tar.gz /tmp/aemu-source /tmp/emulator_controller.proto.b64 /tmp/rtc_service_v2.proto.b64 /tmp/ice_config.proto.b64; \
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
