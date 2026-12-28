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

# ---------- SigLIP 2 (find it in your footage, roadmap step 17) ----------
# Google's model that puts a picture beside the words for it (Apache-2.0), as ONNX: the picture half in 4 bits (8 bits
# found the right picture first 56 times in 100 where this one does 79 and the whole model 81), the words half in 8.
# Pinned to one revision and checked, so a build never picks up another file.
FROM debian:bookworm-slim AS look
ARG LOOK_REPO=https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/dedd1e35000301332db9d8d769b3c0f9d5af72ad
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /opt/look && cd /opt/look \
 && curl -fsSL --retry 3 -o vision.onnx ${LOOK_REPO}/onnx/vision_model_q4.onnx \
 && curl -fsSL --retry 3 -o text.onnx ${LOOK_REPO}/onnx/text_model_quantized.onnx \
 && curl -fsSL --retry 3 -o tokenizer.json ${LOOK_REPO}/tokenizer.json \
 && curl -fsSL --retry 3 -o tokenizer_config.json ${LOOK_REPO}/tokenizer_config.json \
 && printf '%s  %s\n' \
      03e61be280fb24114facd87a1e1e6b2b654aad49845686da2f930c72740914aa vision.onnx \
      3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400 text.onnx \
      cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322 tokenizer.json \
      7c3a247599e741bceba1a3fe0285aea88d1044dc1fad2caa1e48cdd9fd25f630 tokenizer_config.json \
    | sha256sum -c -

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
COPY --from=look /opt/look /opt/look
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
    LOOK_MODEL_DIR=/opt/look \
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
# Members' websites open in a Chrome of their own, kept current (the weekly check in .github/workflows/packages.yml and
# the morning report say when it falls behind), and Chrome runs there, and for AI drawings, as a user with no rights
# and none of the server's environment (media/lockedChrome.ts).
ARG WEB_CHROME_VERSION=159.0.8154.112
ENV WEB_CHROME_VERSION=${WEB_CHROME_VERSION}
ENV WEB_CHROME_PATH=/opt/chrome/chrome-headless-shell/linux-${WEB_CHROME_VERSION}/chrome-headless-shell-linux64/chrome-headless-shell
ENV BROWSER_UID=10001
RUN timeout 900 node node_modules/@puppeteer/browsers/lib/main-cli.js install chrome-headless-shell@${WEB_CHROME_VERSION} --path /opt/chrome \
 && test -x "$WEB_CHROME_PATH" && chmod -R a+rX /opt/chrome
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
