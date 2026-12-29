import ipaddress
import os
import socket
from typing import Any, Optional
from urllib.parse import urlparse

import uvicorn
import yt_dlp
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/120.0.0.0 Safari/537.36"
)

STREAM_BLOCKED_MESSAGE = (
    "Ushbu platforma oqimni serverdan to'g'ridan-to'g'ri bermadi "
    "(410/blok yoki cookie/proxy talab qilinadi)."
)
INVALID_URL_MESSAGE = "Iltimos, to'g'ri http:// yoki https:// video havolasini kiriting."
UNSAFE_URL_MESSAGE = "Ushbu havola manziliga ruxsat berilmagan."

MAX_URL_LENGTH = 2048
BLOCKED_HOSTNAMES = {"localhost", "localhost.localdomain", "metadata.google.internal"}

INDEX_HTML = """<!doctype html>
<html lang="uz">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OvozFormat — Video Yuklovchi va Pleyer</title>
  <meta name="description" content="Video havolasini kiriting — pleyer avtomatik ochiladi, ijro etiladi va yuklab olishingiz mumkin." />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=JetBrains+Mono:wght@500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <script src="https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js" defer></script>
  <style>
    :root {
      color-scheme: light;
      --canvas: #F8F7F4;
      --surface: #FFFFFF;
      --surface-subtle: #F1F3F2;
      --surface-preview: #F7F7F5;
      --ink: #132620;
      --ink-muted: #4E5E58;
      --ink-faint: #6D7D77;
      --border: rgba(19, 38, 32, 0.1);
      --border-strong: rgba(19, 38, 32, 0.18);
      --accent: #C8282B;
      --accent-hover: #A91E21;
      --accent-ring: rgba(200, 40, 43, 0.16);
      --pine: #1B4D3E;
      --gold: #C4932E;
      --gold-soft: #E6C66E;
      --warn-bg: #FEF6E7;
      --warn-border: rgba(154, 91, 19, 0.24);
      --warn-text: #9A5B13;
      --ok-text: #16794B;
      --font-display: "Bricolage Grotesque", ui-sans-serif, system-ui, -apple-system, sans-serif;
      --font-sans: "Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      min-height: 100vh;
      font-family: var(--font-sans);
      color: var(--ink);
      background-color: var(--canvas);
      background-image:
        radial-gradient(ellipse 75% 42% at 50% 0%, rgba(212, 164, 55, 0.08), transparent 65%),
        radial-gradient(ellipse 60% 35% at 88% 4%, rgba(27, 77, 62, 0.07), transparent 70%),
        radial-gradient(ellipse 55% 30% at 8% 8%, rgba(200, 40, 43, 0.045), transparent 65%);
      line-height: 1.5;
      display: flex;
      flex-direction: column;
      -webkit-font-smoothing: antialiased;
    }

    .topbar {
      position: sticky;
      top: 0;
      z-index: 30;
      border-bottom: 1px solid rgba(19, 38, 32, 0.09);
      background: rgba(248, 247, 244, 0.92);
      backdrop-filter: blur(12px);
    }

    .topbar-inner {
      max-width: 1160px;
      margin: 0 auto;
      height: 64px;
      padding: 0 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
    }

    .wordmark {
      font-family: var(--font-display);
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--ink);
      text-decoration: none;
      white-space: nowrap;
    }

    .topbar-nav {
      display: flex;
      align-items: center;
      gap: 24px;
      font-size: 14px;
      font-weight: 500;
      color: var(--ink-muted);
    }

    .topbar-nav a {
      color: inherit;
      text-decoration: none;
      white-space: nowrap;
    }

    .topbar-nav a:hover {
      color: var(--ink);
    }

    .garland {
      width: 100%;
      height: 14px;
      display: block;
      overflow: hidden;
    }

    .container {
      width: 100%;
      max-width: 860px;
      margin: 0 auto;
      padding: 44px 20px 64px;
      flex: 1;
    }

    .eyebrow {
      font-size: 12px;
      font-weight: 600;
      color: var(--pine);
      margin-bottom: 10px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .eyebrow-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--gold);
      display: inline-block;
    }

    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: clamp(1.85rem, 3.4vw, 2.6rem);
      font-weight: 700;
      line-height: 1.1;
      letter-spacing: -0.025em;
      color: var(--ink);
      max-width: 26ch;
    }

    .subtitle {
      margin: 12px 0 28px;
      font-size: 15px;
      color: var(--ink-muted);
      max-width: 60ch;
    }

    .studio-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      box-shadow: 0 14px 40px -20px rgba(19, 38, 32, 0.16);
    }

    .form-label {
      display: block;
      font-size: 14px;
      font-weight: 600;
      color: var(--ink);
      margin-bottom: 8px;
    }

    .input-row {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }

    .url-input {
      flex: 1 1 300px;
      height: 44px;
      padding: 0 14px;
      border-radius: 8px;
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--ink);
      font-family: inherit;
      font-size: 14px;
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .url-input::placeholder {
      color: var(--ink-faint);
    }

    .url-input:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-ring);
    }

    .actions-inline {
      display: flex;
      gap: 8px;
      flex: 0 0 auto;
    }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      height: 44px;
      padding: 0 18px;
      border-radius: 8px;
      font-family: inherit;
      font-size: 14px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      white-space: nowrap;
      border: 1px solid transparent;
      transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.1s ease, opacity 0.15s ease;
    }

    .btn:active:not(:disabled) {
      transform: scale(0.99);
    }

    .btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }

    .btn-primary {
      background: var(--accent);
      color: #FFFFFF;
      box-shadow: 0 8px 18px -8px rgba(200, 40, 43, 0.55);
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--accent-hover);
    }

    .btn-ink {
      background: var(--ink);
      color: #FFFFFF;
    }

    .btn-ink:hover:not(:disabled) {
      background: var(--pine);
    }

    .btn-secondary {
      background: var(--surface);
      border-color: rgba(19, 38, 32, 0.16);
      color: var(--ink);
      font-weight: 500;
    }

    .btn-secondary:hover:not(:disabled) {
      background: var(--surface-subtle);
    }

    .btn-sm {
      height: 38px;
      padding: 0 15px;
      font-size: 13px;
    }

    .platform-hint {
      margin: 10px 0 0;
      font-size: 12px;
      color: var(--ink-muted);
    }

    .spinner {
      width: 15px;
      height: 15px;
      border: 2px solid rgba(255, 255, 255, 0.4);
      border-top-color: #FFFFFF;
      border-radius: 50%;
      animation: spin 0.7s linear infinite;
    }

    @keyframes spin {
      to { transform: rotate(360deg); }
    }

    .preview-card {
      margin-top: 18px;
      padding: 16px;
      border-radius: 12px;
      background: var(--surface-preview);
      border: 1px solid rgba(19, 38, 32, 0.08);
    }

    .meta-row {
      display: flex;
      gap: 14px;
      align-items: flex-start;
    }

    .thumb-wrap {
      width: 156px;
      aspect-ratio: 16 / 9;
      border-radius: 8px;
      overflow: hidden;
      background: #1C1C20;
      flex-shrink: 0;
      position: relative;
    }

    .thumb-wrap img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .duration-badge {
      position: absolute;
      right: 6px;
      bottom: 6px;
      padding: 2px 6px;
      border-radius: 4px;
      background: rgba(0, 0, 0, 0.78);
      color: #FFFFFF;
      font-family: var(--font-mono);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
    }

    .meta-text {
      min-width: 0;
      flex: 1;
    }

    .video-title {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      line-height: 1.35;
      color: var(--ink);
      word-break: break-word;
    }

    .video-meta {
      margin: 4px 0 0;
      font-size: 12px;
      color: var(--ink-muted);
      font-variant-numeric: tabular-nums;
    }

    .status-line {
      margin: 8px 0 0;
      font-size: 12px;
      color: var(--ok-text);
      font-weight: 500;
    }

    .player-wrap {
      margin-top: 14px;
      border-radius: 12px;
      overflow: hidden;
      background: #111312;
    }

    video {
      display: block;
      width: 100%;
      max-height: 360px;
      aspect-ratio: 16 / 9;
      background: #111312;
      object-fit: contain;
    }

    .notice-box {
      margin-top: 12px;
      padding: 12px 14px;
      border-radius: 10px;
      background: var(--warn-bg);
      border: 1px solid var(--warn-border);
      color: var(--warn-text);
      font-size: 13px;
      line-height: 1.5;
    }

    .result-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 14px;
      align-items: center;
    }

    .hidden {
      display: none !important;
    }

    .site-footer {
      border-top: 1px solid rgba(196, 147, 46, 0.35);
      background: var(--ink);
      color: #D7E1DD;
      padding: 26px 24px;
      font-size: 12px;
    }

    .footer-inner {
      max-width: 1160px;
      margin: 0 auto;
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
    }

    .footer-brand {
      font-family: var(--font-display);
      font-size: 14px;
      font-weight: 600;
      color: #FFFFFF;
    }

    .footer-link {
      color: var(--gold-soft);
      text-decoration: none;
    }

    .footer-link:hover {
      text-decoration: underline;
    }

    @media (max-width: 640px) {
      .topbar-inner {
        padding: 0 16px;
      }

      .container {
        padding: 28px 16px 44px;
      }

      .studio-card {
        padding: 18px;
      }

      .actions-inline {
        width: 100%;
      }

      .actions-inline .btn {
        flex: 1;
      }

      .meta-row {
        flex-direction: column;
      }

      .thumb-wrap {
        width: 100%;
      }

      .result-actions .btn {
        flex: 1 1 auto;
      }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="wordmark" href="#konverter">OvozFormat</a>
      <nav class="topbar-nav" aria-label="Asosiy menyu">
        <a href="#konverter">Konverter</a>
        <a href="/health">Holat</a>
      </nav>
    </div>
    <svg class="garland" viewBox="0 0 1200 14" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0,3 Q150,11 300,3 T600,3 T900,3 T1200,3" fill="none" stroke="rgba(19,38,32,0.18)" stroke-width="1"/>
      <circle cx="80" cy="6.5" r="2.6" fill="#C8282B" opacity="0.85"/>
      <circle cx="200" cy="5" r="2.6" fill="#C4932E" opacity="0.9"/>
      <circle cx="320" cy="4.2" r="2.6" fill="#1B4D3E" opacity="0.85"/>
      <circle cx="440" cy="6.5" r="2.6" fill="#C8282B" opacity="0.85"/>
      <circle cx="560" cy="5" r="2.6" fill="#C4932E" opacity="0.9"/>
      <circle cx="680" cy="4.5" r="2.6" fill="#1B4D3E" opacity="0.85"/>
      <circle cx="800" cy="6.5" r="2.6" fill="#C8282B" opacity="0.85"/>
      <circle cx="920" cy="4.8" r="2.6" fill="#C4932E" opacity="0.9"/>
      <circle cx="1040" cy="6" r="2.6" fill="#1B4D3E" opacity="0.85"/>
      <circle cx="1140" cy="4.6" r="2.6" fill="#C8282B" opacity="0.85"/>
    </svg>
  </header>

  <main id="konverter" class="container">
    <div class="eyebrow">
      <span class="eyebrow-dot" aria-hidden="true"></span>
      <span>OvozFormat · Universal video pleyer va yuklovchi</span>
    </div>
    <h1>Video havolasini kiriting — pleyer avtomatik ochiladi</h1>
    <p class="subtitle">
      Havolani joylashtirishingiz bilan server oqimni tekshiradi, mediapleyerni ochadi, videoni avtomatik ijro etadi va yuklab olish tugmasini chiqaradi.
    </p>

    <section class="studio-card" aria-label="Video yuklovchi studiya">
      <form id="inspect-form" novalidate>
        <label class="form-label" for="video-url">Video havolasi</label>
        <div class="input-row">
          <input
            id="video-url"
            class="url-input"
            type="url"
            inputmode="url"
            autocomplete="off"
            placeholder="https://example.com/video.mp4 yoki YouTube, TikTok, Instagram havolasi"
            required
          />
          <div class="actions-inline">
            <button id="paste-btn" class="btn btn-secondary" type="button">Joylashtirish</button>
            <button id="submit-btn" class="btn btn-primary" type="submit">
              <span id="submit-spinner" class="spinner hidden" aria-hidden="true"></span>
              <span id="submit-label">Tekshirish / Yuklash</span>
            </button>
          </div>
        </div>
        <p class="platform-hint">YouTube · TikTok · Instagram · Vimeo · X · Dailymotion · VK · Telegram · to‘g‘ridan-to‘g‘ri MP4 / HLS (.m3u8)</p>
      </form>

      <div id="preview-card" class="preview-card hidden" aria-live="polite">
        <div id="meta-row" class="meta-row hidden">
          <div id="thumb-wrap" class="thumb-wrap hidden">
            <img id="video-thumb" alt="Video rasmi" referrerpolicy="no-referrer" />
            <span id="duration-badge" class="duration-badge hidden"></span>
          </div>
          <div class="meta-text">
            <h2 id="video-title" class="video-title"></h2>
            <p id="video-meta" class="video-meta"></p>
            <p id="status-line" class="status-line hidden"></p>
          </div>
        </div>

        <div id="player-wrap" class="player-wrap hidden">
          <video id="video-player" controls autoplay playsinline preload="auto"></video>
        </div>

        <div id="notice-box" class="notice-box hidden" role="alert"></div>

        <div class="result-actions">
          <button id="download-btn" class="btn btn-ink btn-sm hidden" type="button">
            Yuklab olish (MP4)
          </button>
          <a
            id="open-site-link"
            class="btn btn-secondary btn-sm hidden"
            target="_blank"
            rel="noopener noreferrer"
          >
            Asl saytda ochish
          </a>
          <button id="reset-btn" class="btn btn-secondary btn-sm" type="button">Tozalash</button>
        </div>
      </div>
    </section>
  </main>

  <footer class="site-footer">
    <div class="footer-inner">
      <div>
        <span class="footer-brand">OvozFormat</span>
        <span style="margin:0 8px;color:#8CA39A;">·</span>
        <span>Ochiq oqimlar to‘g‘ridan-to‘g‘ri brauzerda ijro etiladi</span>
      </div>
      <a class="footer-link" href="/health">Server holati (/health)</a>
    </div>
  </footer>

  <script>
    (() => {
      const BLOCKED_FALLBACK = "Ushbu platforma oqimni serverdan to'g'ridan-to'g'ri bermadi (410/blok yoki cookie/proxy talab qilinadi).";

      const form = document.getElementById("inspect-form");
      const urlInput = document.getElementById("video-url");
      const pasteBtn = document.getElementById("paste-btn");
      const submitBtn = document.getElementById("submit-btn");
      const submitSpinner = document.getElementById("submit-spinner");
      const submitLabel = document.getElementById("submit-label");

      const previewCard = document.getElementById("preview-card");
      const metaRow = document.getElementById("meta-row");
      const thumbWrap = document.getElementById("thumb-wrap");
      const videoThumb = document.getElementById("video-thumb");
      const durationBadge = document.getElementById("duration-badge");
      const videoTitle = document.getElementById("video-title");
      const videoMeta = document.getElementById("video-meta");
      const statusLine = document.getElementById("status-line");

      const playerWrap = document.getElementById("player-wrap");
      const videoPlayer = document.getElementById("video-player");
      const noticeBox = document.getElementById("notice-box");
      const downloadBtn = document.getElementById("download-btn");
      const openSiteLink = document.getElementById("open-site-link");
      const resetBtn = document.getElementById("reset-btn");

      let hlsInstance = null;
      let activeAbort = null;
      let debounceTimer = null;
      let lastInspectedUrl = "";
      let isInspecting = false;
      let currentStreamUrl = "";
      let currentTitle = "video";
      let currentIsHls = false;
      let currentExt = "mp4";

      function isSafeHttpUrl(raw) {
        if (typeof raw !== "string" || !raw.trim()) return false;
        try {
          const parsed = new URL(raw.trim());
          return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch {
          return false;
        }
      }

      function formatDuration(sec) {
        if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return "";
        const total = Math.floor(sec);
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        const pad = (n) => String(n).padStart(2, "0");
        return h > 0 ? h + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
      }

      function sanitizeFilename(name, ext) {
        const cleaned = (name || "video")
          .replace(/[<>:"/\\\\|?*\\x00-\\x1F]/g, "")
          .trim()
          .slice(0, 72) || "video";
        const safeExt = /^[a-z0-9]{2,5}$/i.test(ext || "") ? ext.toLowerCase() : "mp4";
        return cleaned + "." + safeExt;
      }

      function destroyPlayer() {
        if (hlsInstance) {
          hlsInstance.destroy();
          hlsInstance = null;
        }
        videoPlayer.pause();
        videoPlayer.muted = false;
        videoPlayer.removeAttribute("src");
        videoPlayer.removeAttribute("poster");
        videoPlayer.load();
      }

      function tryAutoPlay() {
        const p = videoPlayer.play();
        if (p && typeof p.catch === "function") {
          p.catch(() => {
            videoPlayer.muted = true;
            videoPlayer.play().catch(() => {});
          });
        }
      }

      function setLoading(loading) {
        isInspecting = loading;
        submitBtn.disabled = loading;
        pasteBtn.disabled = loading;
        submitSpinner.classList.toggle("hidden", !loading);
        submitLabel.textContent = loading ? "Tekshirilmoqda..." : "Tekshirish / Yuklash";
      }

      function showNotice(message) {
        noticeBox.textContent = message;
        noticeBox.classList.remove("hidden");
      }

      function resetPreview() {
        destroyPlayer();
        currentStreamUrl = "";
        currentTitle = "video";
        currentIsHls = false;
        currentExt = "mp4";
        previewCard.classList.add("hidden");
        metaRow.classList.add("hidden");
        thumbWrap.classList.add("hidden");
        durationBadge.classList.add("hidden");
        statusLine.classList.add("hidden");
        playerWrap.classList.add("hidden");
        noticeBox.classList.add("hidden");
        downloadBtn.classList.add("hidden");
        openSiteLink.classList.add("hidden");
        videoThumb.removeAttribute("src");
      }

      function showBlockedState(originalUrl, message) {
        destroyPlayer();
        playerWrap.classList.add("hidden");
        downloadBtn.classList.add("hidden");
        metaRow.classList.add("hidden");
        previewCard.classList.remove("hidden");
        showNotice(message || BLOCKED_FALLBACK);

        if (isSafeHttpUrl(originalUrl)) {
          openSiteLink.setAttribute("href", originalUrl);
          openSiteLink.classList.remove("hidden");
        } else {
          openSiteLink.classList.add("hidden");
        }
      }

      function attachAndPlay(streamUrl, isHls, posterUrl) {
        destroyPlayer();
        if (posterUrl && isSafeHttpUrl(posterUrl)) {
          videoPlayer.setAttribute("poster", posterUrl);
        }

        playerWrap.classList.remove("hidden");

        if (isHls && window.Hls && window.Hls.isSupported()) {
          hlsInstance = new window.Hls({ enableWorker: true });
          hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, () => {
            tryAutoPlay();
          });
          hlsInstance.on(window.Hls.Events.ERROR, (_event, data) => {
            if (data && data.fatal) {
              playerWrap.classList.add("hidden");
              showNotice(BLOCKED_FALLBACK);
            }
          });
          hlsInstance.loadSource(streamUrl);
          hlsInstance.attachMedia(videoPlayer);
        } else {
          videoPlayer.setAttribute("src", streamUrl);
          tryAutoPlay();
        }
      }

      videoPlayer.addEventListener("loadedmetadata", () => {
        if (currentStreamUrl) {
          tryAutoPlay();
        }
      });

      videoPlayer.addEventListener("error", () => {
        if (!currentStreamUrl) return;
        playerWrap.classList.add("hidden");
        showNotice(BLOCKED_FALLBACK);
      });

      videoThumb.addEventListener("error", () => {
        thumbWrap.classList.add("hidden");
      });

      async function inspectUrl(rawUrl, force) {
        const trimmed = (rawUrl || "").trim();
        if (!trimmed) return;
        if (!isSafeHttpUrl(trimmed)) {
          if (force) {
            resetPreview();
            previewCard.classList.remove("hidden");
            showNotice("Iltimos, to'g'ri http:// yoki https:// video havolasini kiriting.");
          }
          return;
        }
        if (!force && trimmed === lastInspectedUrl && isInspecting) return;

        if (activeAbort) activeAbort.abort();
        const controller = new AbortController();
        activeAbort = controller;
        lastInspectedUrl = trimmed;

        resetPreview();
        previewCard.classList.remove("hidden");
        videoTitle.textContent = "Video ma'lumotlari va oqim tekshirilmoqda...";
        videoMeta.textContent = "";
        statusLine.classList.add("hidden");
        metaRow.classList.remove("hidden");
        thumbWrap.classList.add("hidden");
        setLoading(true);

        try {
          const res = await fetch("/info?url=" + encodeURIComponent(trimmed), {
            signal: controller.signal,
          });
          let data = null;
          try {
            data = await res.json();
          } catch {
            data = null;
          }
          if (controller.signal.aborted) return;

          if (!res.ok || !data || !isSafeHttpUrl(data.stream_url)) {
            const detail = data && typeof data.detail === "string" ? data.detail : BLOCKED_FALLBACK;
            showBlockedState(trimmed, detail);
            return;
          }

          currentStreamUrl = data.stream_url;
          currentTitle = typeof data.title === "string" && data.title.trim() ? data.title.trim() : "Video";
          currentIsHls = Boolean(data.is_hls) || /\\.m3u8(\\?|$)/i.test(currentStreamUrl);
          currentExt = typeof data.ext === "string" && data.ext.trim() ? data.ext.trim() : (currentIsHls ? "m3u8" : "mp4");

          const pageUrl = isSafeHttpUrl(data.webpage_url) ? data.webpage_url : trimmed;
          const formattedDur = formatDuration(data.duration);

          videoTitle.textContent = currentTitle;
          const metaParts = [];
          if (typeof data.extractor === "string" && data.extractor.trim()) metaParts.push(data.extractor.trim());
          if (formattedDur) metaParts.push(formattedDur);
          metaParts.push(currentIsHls ? "HLS" : currentExt.toUpperCase());
          videoMeta.textContent = metaParts.join(" · ");

          statusLine.textContent = "Oqim tayyor — pleyer ochildi va avtomatik ijro boshlandi.";
          statusLine.classList.remove("hidden");

          if (isSafeHttpUrl(data.thumbnail)) {
            videoThumb.setAttribute("src", data.thumbnail);
            thumbWrap.classList.remove("hidden");
            if (formattedDur) {
              durationBadge.textContent = formattedDur;
              durationBadge.classList.remove("hidden");
            }
          } else {
            thumbWrap.classList.add("hidden");
          }

          noticeBox.classList.add("hidden");
          attachAndPlay(currentStreamUrl, currentIsHls, data.thumbnail);

          downloadBtn.textContent = currentIsHls ? "Oqimni ochish (HLS)" : "Yuklab olish (" + currentExt.toUpperCase() + ")";
          downloadBtn.classList.remove("hidden");

          openSiteLink.setAttribute("href", pageUrl);
          openSiteLink.classList.remove("hidden");
        } catch (err) {
          if (err && err.name === "AbortError") return;
          showBlockedState(trimmed, BLOCKED_FALLBACK);
        } finally {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        }
      }

      // Auto-open player as soon as a valid video link is typed or pasted
      urlInput.addEventListener("input", () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        const val = (urlInput.value || "").trim();
        if (!val) {
          if (activeAbort) activeAbort.abort();
          lastInspectedUrl = "";
          resetPreview();
          return;
        }
        if (!isSafeHttpUrl(val) || val === lastInspectedUrl) return;
        debounceTimer = setTimeout(() => {
          void inspectUrl(val, false);
        }, 350);
      });

      urlInput.addEventListener("paste", () => {
        setTimeout(() => {
          const val = (urlInput.value || "").trim();
          if (isSafeHttpUrl(val)) {
            if (debounceTimer) clearTimeout(debounceTimer);
            void inspectUrl(val, true);
          }
        }, 30);
      });

      pasteBtn.addEventListener("click", async () => {
        try {
          const text = (await navigator.clipboard.readText() || "").trim();
          if (text) {
            urlInput.value = text;
            if (debounceTimer) clearTimeout(debounceTimer);
            void inspectUrl(text, true);
          }
        } catch {
          previewCard.classList.remove("hidden");
          showNotice("Buferdan o'qishga ruxsat berilmadi. Havolani qo'lda joylashtiring.");
        }
      });

      resetBtn.addEventListener("click", () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        if (activeAbort) activeAbort.abort();
        lastInspectedUrl = "";
        urlInput.value = "";
        setLoading(false);
        resetPreview();
        urlInput.focus();
      });

      downloadBtn.addEventListener("click", async () => {
        if (!isSafeHttpUrl(currentStreamUrl)) return;

        if (currentIsHls) {
          window.open(currentStreamUrl, "_blank", "noopener,noreferrer");
          return;
        }

        downloadBtn.disabled = true;
        const originalText = downloadBtn.textContent;
        downloadBtn.textContent = "Yuklanmoqda...";

        try {
          const response = await fetch(currentStreamUrl, { mode: "cors" });
          if (!response.ok) throw new Error("Download failed");
          const blob = await response.blob();
          const objectUrl = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = objectUrl;
          link.download = sanitizeFilename(currentTitle, currentExt);
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
        } catch {
          const link = document.createElement("a");
          link.href = currentStreamUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          document.body.appendChild(link);
          link.click();
          link.remove();
        } finally {
          downloadBtn.disabled = false;
          downloadBtn.textContent = originalText;
        }
      });

      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (debounceTimer) clearTimeout(debounceTimer);
        void inspectUrl(urlInput.value, true);
      });
    })();
  </script>
</body>
</html>
"""

app = FastAPI(title="OvozFormat Video Downloader API")

# Public unauthenticated metadata endpoint; credentials stay disabled with wildcard origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "OPTIONS"],
    allow_headers=["*"],
)


class HealthResponse(BaseModel):
    status: str


class VideoInfoResponse(BaseModel):
    title: str
    thumbnail: Optional[str] = None
    duration: Optional[float] = None
    stream_url: str
    ext: Optional[str] = None
    is_hls: bool = False
    extractor: Optional[str] = None
    webpage_url: str


def _is_disallowed_ip(ip_str: str) -> bool:
    cleaned = ip_str.split("%", 1)[0]
    ip = ipaddress.ip_address(cleaned)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def validate_public_url(raw_url: str) -> str:
    url = raw_url.strip()
    if not url or len(url) > MAX_URL_LENGTH:
        raise HTTPException(status_code=400, detail=INVALID_URL_MESSAGE)

    try:
        parsed = urlparse(url)
    except ValueError:
        raise HTTPException(status_code=400, detail=INVALID_URL_MESSAGE)

    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise HTTPException(status_code=400, detail=INVALID_URL_MESSAGE)

    if parsed.username or parsed.password:
        raise HTTPException(status_code=400, detail=UNSAFE_URL_MESSAGE)

    hostname = parsed.hostname.lower().rstrip(".")
    if (
        hostname in BLOCKED_HOSTNAMES
        or hostname.endswith(".localhost")
        or hostname.endswith(".local")
        or hostname.endswith(".internal")
    ):
        raise HTTPException(status_code=400, detail=UNSAFE_URL_MESSAGE)

    # Check literal IP addresses immediately.
    try:
        if _is_disallowed_ip(hostname):
            raise HTTPException(status_code=400, detail=UNSAFE_URL_MESSAGE)
    except ValueError:
        pass

    # Resolve hostname to block private/loopback/link-local targets.
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        addr_info = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise HTTPException(
            status_code=400,
            detail="Havola domeni topilmadi. Havolani tekshirib qayta urinib ko'ring.",
        )

    if not addr_info:
        raise HTTPException(status_code=400, detail=INVALID_URL_MESSAGE)

    for entry in addr_info:
        resolved_ip = entry[4][0]
        if _is_disallowed_ip(resolved_ip):
            raise HTTPException(status_code=400, detail=UNSAFE_URL_MESSAGE)

    return url


def _is_youtube_url(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return (
        host == "youtu.be"
        or host == "youtube.com"
        or host.endswith(".youtube.com")
        or host == "youtube-nocookie.com"
        or host.endswith(".youtube-nocookie.com")
    )


def build_ydl_opts(target_url: str) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "socket_timeout": 20,
        "http_headers": {
            "User-Agent": BROWSER_USER_AGENT,
        },
    }

    if _is_youtube_url(target_url):
        opts["extractor_args"] = {
            "youtube": {
                "player_client": ["android", "web"],
            }
        }

    cookies_file = os.environ.get("YTDLP_COOKIES_FILE", "").strip()
    if cookies_file and os.path.isfile(cookies_file) and os.access(cookies_file, os.R_OK):
        opts["cookiefile"] = cookies_file

    return opts


def _is_http_url(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    parsed = urlparse(value)
    return parsed.scheme in {"http", "https"} and bool(parsed.hostname)


def _is_hls_format(fmt: dict[str, Any], url: str) -> bool:
    protocol = str(fmt.get("protocol") or "").lower()
    ext = str(fmt.get("ext") or "").lower()
    return "m3u8" in protocol or ext == "m3u8" or ".m3u8" in url.lower()


def pick_stream(info: dict[str, Any]) -> tuple[Optional[str], Optional[str], bool]:
    formats = [f for f in (info.get("formats") or []) if isinstance(f, dict) and _is_http_url(f.get("url"))]

    def has_av(fmt: dict[str, Any]) -> bool:
        return fmt.get("vcodec") not in (None, "none") and fmt.get("acodec") not in (None, "none")

    def sort_key(fmt: dict[str, Any]) -> tuple[float, float]:
        return (float(fmt.get("height") or 0), float(fmt.get("tbr") or 0))

    # 1. Direct muxed MP4 with both audio and video (best for <video> + download).
    muxed_mp4 = [
        f for f in formats
        if has_av(f) and str(f.get("ext") or "").lower() == "mp4" and not _is_hls_format(f, f["url"])
    ]
    if muxed_mp4:
        best = max(muxed_mp4, key=sort_key)
        return best["url"], best.get("ext") or "mp4", False

    # 2. Any direct muxed video+audio format.
    muxed_any = [
        f for f in formats
        if has_av(f) and not _is_hls_format(f, f["url"])
    ]
    if muxed_any:
        best = max(muxed_any, key=sort_key)
        return best["url"], best.get("ext"), False

    # 3. HLS (.m3u8) stream with video.
    hls_video = [
        f for f in formats
        if f.get("vcodec") not in (None, "none") and _is_hls_format(f, f["url"])
    ]
    if hls_video:
        best = max(hls_video, key=sort_key)
        return best["url"], best.get("ext") or "m3u8", True

    # 4. Top-level direct stream URL returned by yt-dlp.
    top_url = info.get("url")
    if _is_http_url(top_url):
        is_hls = ".m3u8" in top_url.lower() or str(info.get("ext") or "").lower() == "m3u8"
        return top_url, info.get("ext"), is_hls

    return None, None, False


def map_yt_dlp_error(exc: Exception) -> tuple[int, str]:
    msg = str(exc).lower()
    if any(
        token in msg
        for token in (
            "410",
            "gone",
            "403",
            "forbidden",
            "401",
            "429",
            "sign in",
            "login",
            "cookies",
            "age",
            "confirm you’re not a bot",
            "confirm you're not a bot",
            "bot",
            "blocked",
            "geo",
            "not available",
            "private",
            "captcha",
        )
    ):
        return 422, STREAM_BLOCKED_MESSAGE

    if "unsupported url" in msg:
        return 400, "Ushbu platforma yoki havola turi qo'llab-quvvatlanmaydi."

    return 502, STREAM_BLOCKED_MESSAGE


@app.get("/", response_class=HTMLResponse)
def index_page() -> HTMLResponse:
    return HTMLResponse(content=INDEX_HTML)


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    return HealthResponse(status="ok")


@app.get("/info", response_model=VideoInfoResponse)
def get_video_info(
    url: str = Query(..., description="Video sahifasining http/https havolasi"),
) -> VideoInfoResponse:
    safe_url = validate_public_url(url)
    ydl_opts = build_ydl_opts(safe_url)

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(safe_url, download=False)
    except yt_dlp.utils.DownloadError as exc:
        status_code, detail = map_yt_dlp_error(exc)
        raise HTTPException(status_code=status_code, detail=detail)
    except Exception:
        raise HTTPException(status_code=502, detail=STREAM_BLOCKED_MESSAGE)

    if not isinstance(info, dict):
        raise HTTPException(status_code=502, detail=STREAM_BLOCKED_MESSAGE)

    # If a playlist slipped through, pick the first entry.
    if info.get("_type") == "playlist":
        entries = [e for e in (info.get("entries") or []) if isinstance(e, dict)]
        if not entries:
            raise HTTPException(status_code=422, detail=STREAM_BLOCKED_MESSAGE)
        info = entries[0]

    stream_url, ext, is_hls = pick_stream(info)
    if not stream_url:
        raise HTTPException(status_code=422, detail=STREAM_BLOCKED_MESSAGE)

    thumbnail = info.get("thumbnail") if _is_http_url(info.get("thumbnail")) else None
    webpage_url = info.get("webpage_url") if _is_http_url(info.get("webpage_url")) else safe_url

    return VideoInfoResponse(
        title=str(info.get("title") or "Video"),
        thumbnail=thumbnail,
        duration=float(info["duration"]) if isinstance(info.get("duration"), (int, float)) else None,
        stream_url=stream_url,
        ext=str(ext) if ext else None,
        is_hls=is_hls,
        extractor=str(info.get("extractor_key") or info.get("extractor") or "") or None,
        webpage_url=webpage_url,
    )


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run("app:app", host="0.0.0.0", port=port)
