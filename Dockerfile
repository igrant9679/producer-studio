# Producer Studio — single image for the web (API + SPA) and worker services.
#   docker build -t producer-studio .
#   docker run -p 8787:8787 -v ps-data:/data -e SECRETS_KEY=... producer-studio
# ROLE=all|api|worker selects what the container runs (default all).

# ---------- whisper.cpp (speech-to-text) ----------
FROM debian:bookworm-slim AS whisper
ARG WHISPER_REF=v1.7.6
ARG WHISPER_MODEL=small.en
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch ${WHISPER_REF} https://github.com/ggml-org/whisper.cpp /src/whisper.cpp
WORKDIR /src/whisper.cpp
RUN cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DWHISPER_BUILD_TESTS=OFF \
 && cmake --build build -j"$(nproc)" --config Release --target whisper-cli \
 && mkdir -p /opt/whisper \
 && cp build/bin/whisper-cli /opt/whisper/whisper-cli
RUN curl -fsSL -o /opt/whisper/ggml-${WHISPER_MODEL}.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${WHISPER_MODEL}.bin
# Other languages (roadmap step 11b): a multilingual model beside the English one (about 190 MB, 5-bit), which hears
# about 100 languages and tells which one is spoken; English stays on the English model.
ARG WHISPER_MODEL_MULTI=small-q5_1
RUN curl -fsSL -o /opt/whisper/ggml-${WHISPER_MODEL_MULTI}.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${WHISPER_MODEL_MULTI}.bin

# ---------- dependencies + web build ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/server/package.json apps/server/package.json
# The lockfile covers every workspace; the desktop one is needed for `npm ci` to validate, but its Electron
# binary is not (the server image never runs Electron).
COPY apps/desktop/package.json apps/desktop/package.json
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
# onnxruntime-node (Kokoro's voice, through @huggingface/transformers) downloads its CUDA binaries from GitHub on
# Linux/x64 at install. The server has no GPU and runs the CPU library bundled in the package; and the download
# (onnxruntime-linux-x64-gpu-1.21.0.tgz) answers 404 now, which failed every build that had to run `npm ci` again
# (19 Nov 2026, when the build cache for this step was gone).
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build -w @producer/web

# ---------- runtime ----------
FROM node:22-bookworm-slim
# ffmpeg + the shared libraries chrome-headless-shell (HyperFrames renderer) needs. The editor's fonts are bundled
# (render/fonts.ts); emoji and Chinese/Japanese/Korean text fall back to the Noto fonts here, as they fall back to
# the viewer's system fonts in the preview.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg ca-certificates tini unzip \
      fontconfig fonts-liberation fonts-noto-color-emoji fonts-noto-cjk libnss3 libatk-bridge2.0-0 libatk1.0-0 libgbm1 libasound2 libxkbcommon0 libxcomposite1 \
      libxdamage1 libxrandr2 libxfixes3 libxext6 libx11-6 libxcb1 libpango-1.0-0 libcairo2 libcups2 libdrm2 \
      libdbus-1-3 libexpat1 libglib2.0-0 libgomp1 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app /app
COPY --from=whisper /opt/whisper /opt/whisper
ENV NODE_ENV=production \
    PORT=8787 \
    ROLE=all \
    MODE=cloud \
    DATA_DIR=/data \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    FFPROBE_PATH=/usr/bin/ffprobe \
    WHISPER_CLI=/opt/whisper/whisper-cli \
    WHISPER_MODEL=/opt/whisper/ggml-small.en.bin \
    WHISPER_MODEL_MULTI=/opt/whisper/ggml-small-q5_1.bin \
    KOKORO_CACHE=/opt/kokoro \
    PRODUCER_SKILL_DIR=/app/apps/server/skill \
    HYPERFRAMES_NO_TELEMETRY=1
# Pre-fetch the headless Chrome used by HyperFrames and the Kokoro-82M model so the first job doesn't download them.
# Chrome is installed with @puppeteer/browsers (non-interactive; `hyperframes browser ensure` can hang without a TTY)
# at the version HyperFrames pins, and HyperFrames is pointed at it explicitly.
ARG CHROME_VERSION=152.0.7977.30
ENV PRODUCER_HEADLESS_SHELL_PATH=/opt/chrome/chrome-headless-shell/linux-${CHROME_VERSION}/chrome-headless-shell-linux64/chrome-headless-shell
ENV CHROME_PATH=${PRODUCER_HEADLESS_SHELL_PATH}
RUN timeout 900 node node_modules/@puppeteer/browsers/lib/main-cli.js install chrome-headless-shell@${CHROME_VERSION} --path /opt/chrome \
 && test -x "$PRODUCER_HEADLESS_SHELL_PATH"
ARG PREFETCH=1
RUN if [ "$PREFETCH" = "1" ]; then \
      mkdir -p /opt/kokoro \
      && (echo '{"id":"w","type":"warm"}' | timeout 900 node apps/server/scripts/tts-worker.mjs || echo "kokoro prefetch skipped"); \
    fi
# /data holds renders and scratch files; on Railway attach a volume there (VOLUME is not allowed in Railway builds).
RUN mkdir -p /data
EXPOSE 8787
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--import", "tsx", "apps/server/src/index.ts"]
