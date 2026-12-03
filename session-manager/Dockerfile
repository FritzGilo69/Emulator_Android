# Build a combined Android Emulator + Google WebRTC gateway image.
# Override EMULATOR_BASE_IMAGE with an image produced by Google's emu-docker
# when a newer Android API level is required.
ARG EMULATOR_BASE_IMAGE=us-docker.pkg.dev/android-emulator-268719/images/30-google-x64-no-metrics:30.1.2
FROM ${EMULATOR_BASE_IMAGE}

USER root
ARG GOOGLE_EMULATOR_SCRIPTS_REF=0aa7b0dc0556a8fa1827bf5c8a2f2a04e5301fb6
ARG PYTHON_VERSION=3.12

RUN apt-get update \
    && apt-get install -y --no-install-recommends software-properties-common ca-certificates git build-essential \
    && add-apt-repository -y ppa:deadsnakes/ppa \
    && apt-get update \
    && apt-get install -y --no-install-recommends python${PYTHON_VERSION} python${PYTHON_VERSION}-venv python${PYTHON_VERSION}-dev \
    && rm -rf /var/lib/apt/lists/*

COPY session-manager/patches/enable-ice-servers.py /tmp/enable-ice-servers.py

RUN git init /tmp/android-emulator-container-scripts \
    && git -C /tmp/android-emulator-container-scripts remote add origin https://github.com/google/android-emulator-container-scripts.git \
    && git -C /tmp/android-emulator-container-scripts fetch --depth=1 origin ${GOOGLE_EMULATOR_SCRIPTS_REF} \
    && git -C /tmp/android-emulator-container-scripts checkout --detach FETCH_HEAD \
    && python${PYTHON_VERSION} -m venv /opt/emulator-gateway-venv \
    && /opt/emulator-gateway-venv/bin/pip install --no-cache-dir /tmp/android-emulator-container-scripts/gateway \
    && rm -rf /tmp/android-emulator-container-scripts \
    && /opt/emulator-gateway-venv/bin/python /tmp/enable-ice-servers.py \
    && rm -f /tmp/enable-ice-servers.py \
    && /opt/emulator-gateway-venv/bin/videobridge-gateway --help >/dev/null

# Fail the image build early if the selected Google base does not contain the
# launcher and emulator binaries expected by the combined entrypoint.
RUN test -x /android/sdk/launch-emulator.sh \
    && test -x /android/sdk/emulator/emulator \
    && test -x /android/sdk/platform-tools/adb

COPY session-manager/start-emulator-webrtc.sh /android/sdk/start-emulator-webrtc.sh
RUN chmod 0755 /android/sdk/start-emulator-webrtc.sh

EXPOSE 8080
ENTRYPOINT ["/android/sdk/start-emulator-webrtc.sh"]
