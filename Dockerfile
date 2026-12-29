FROM node:22-bookworm-slim

# Install FFmpeg, FFprobe, Python 3 (for yt-dlp zipapp), curl and TLS certs
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg python3 curl ca-certificates && \
    rm -rf /var/lib/apt/lists/*

# Pre-install latest official yt-dlp binary so cold starts stay fast on Render
RUN curl -fSL --proto '=https' https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp && \
    chmod a+rx /usr/local/bin/yt-dlp && \
    python3 /usr/local/bin/yt-dlp --version

WORKDIR /app

# Copy manifest files and install dependencies (includes tsx and vite for build + runtime)
COPY package.json ./
RUN npm install --no-audit --no-fund

# Copy application source and build the Vite frontend into dist/
COPY . .
RUN npm run build

# Render injects PORT dynamically (default 10000)
ENV NODE_ENV=production
ENV PORT=10000
ENV HOST=0.0.0.0

EXPOSE 10000

CMD ["./node_modules/.bin/tsx", "server.ts"]
