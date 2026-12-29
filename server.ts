import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import express from 'express';
import multer from 'multer';
import {
  ALLOWED_MP3_BITRATES,
  ALLOWED_MP4_PRESETS,
  JOB_TEMP_DIR,
  MAX_FILE_BYTES,
  STREAM_BLOCKED_MESSAGE,
  cancelAndRemoveJob,
  cleanupExpiredJobs,
  clearStaleTempFiles,
  createJobRecord,
  detectCapabilities,
  ensureTempDir,
  ensureYtDlpReady,
  fetchRemoteStreamWithSafeRedirects,
  fetchSafeThumbnail,
  generateSampleVideo,
  getJob,
  getStreamProxyEntry,
  getYtDlpStatus,
  inspectRemoteMediaMetadata,
  probeMediaFile,
  registerStreamProxyEntry,
  runConversionJob,
  serializeJob,
  type Mp3Bitrate,
  type Mp4Preset,
  type OutputFormat,
} from './server/media.ts';
import {
  assertSafeRemoteUrl,
  isValidJobId,
  resolveSafePath,
  validateExternalUrlSyntax,
} from './server/security.ts';

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const isProduction = process.env.NODE_ENV === 'production';

ensureTempDir();
clearStaleTempFiles();

const cleanupInterval = setInterval(cleanupExpiredJobs, 5 * 60 * 1000);
cleanupInterval.unref();

const ALLOWED_EXTENSIONS = new Set([
  '.mp4', '.mov', '.webm', '.mkv', '.avi', '.flv', '.wmv', '.m4v', '.3gp',
  '.mp3', '.m4a', '.wav', '.ogg', '.aac', '.flac',
]);

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureTempDir();
    cb(null, JOB_TEMP_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.mp4';
    cb(null, `${crypto.randomUUID()}-upload${safeExt}`);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: {
    fileSize: MAX_FILE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    const okMime = mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/octet-stream';
    const okExt = !ext || ALLOWED_EXTENSIONS.has(ext);
    if (!okMime && !okExt) {
      cb(new Error('Faqat video yoki audio fayllarini yuklash mumkin.'));
      return;
    }
    cb(null, true);
  },
});

function parseFormat(raw: unknown): OutputFormat {
  return raw === 'mp4' ? 'mp4' : 'mp3';
}

function parseMp3Bitrate(raw: unknown): Mp3Bitrate {
  const num = Number.parseInt(String(raw ?? '192'), 10);
  if ((ALLOWED_MP3_BITRATES as readonly number[]).includes(num)) {
    return num as Mp3Bitrate;
  }
  return 192;
}

function parseMp4Preset(raw: unknown): Mp4Preset {
  const str = String(raw ?? '720p');
  if ((ALLOWED_MP4_PRESETS as readonly string[]).includes(str)) {
    return str as Mp4Preset;
  }
  return '720p';
}

function parseOptionalSeconds(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return undefined;
  return num;
}

function identifyServerPlatform(rawUrl: string): { id: string; label: string; isDirectMedia: boolean } {
  let host = '';
  let pathname = '';
  try {
    const parsed = new URL(rawUrl);
    host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    pathname = parsed.pathname.toLowerCase();
  } catch {
    return { id: 'unknown', label: 'Noma’lum havola', isDirectMedia: false };
  }

  if (/\.(mp4|webm|mov|mkv|avi|flv|m4v|3gp|mp3|m4a|wav|ogg|m3u8)(\?|$)/i.test(pathname)) {
    return { id: 'direct', label: 'To‘g‘ridan-to‘g‘ri media fayl', isDirectMedia: true };
  }
  if (host === 'youtu.be' || host.endsWith('youtube.com')) return { id: 'youtube', label: 'YouTube', isDirectMedia: false };
  if (host.endsWith('tiktok.com')) return { id: 'tiktok', label: 'TikTok', isDirectMedia: false };
  if (host.endsWith('instagram.com')) return { id: 'instagram', label: 'Instagram', isDirectMedia: false };
  if (host.endsWith('facebook.com') || host === 'fb.watch') return { id: 'facebook', label: 'Facebook', isDirectMedia: false };
  if (host.endsWith('vimeo.com')) return { id: 'vimeo', label: 'Vimeo', isDirectMedia: false };
  if (host === 'x.com' || host.endsWith('twitter.com')) return { id: 'x', label: 'X (Twitter)', isDirectMedia: false };
  if (host.endsWith('soundcloud.com')) return { id: 'soundcloud', label: 'SoundCloud', isDirectMedia: false };
  if (host.endsWith('reddit.com') || host === 'v.redd.it') return { id: 'reddit', label: 'Reddit', isDirectMedia: false };
  if (host.endsWith('twitch.tv')) return { id: 'twitch', label: 'Twitch', isDirectMedia: false };
  if (host.endsWith('pinterest.com') || host === 'pin.it') return { id: 'pinterest', label: 'Pinterest', isDirectMedia: false };
  if (host.endsWith('vk.com') || host.endsWith('vkvideo.ru')) return { id: 'vk', label: 'VK Video', isDirectMedia: false };
  if (host.endsWith('ok.ru')) return { id: 'ok', label: 'OK.ru', isDirectMedia: false };
  if (host.endsWith('bilibili.com') || host === 'b23.tv') return { id: 'bilibili', label: 'Bilibili', isDirectMedia: false };
  if (host === 't.me' || host.endsWith('telegram.me')) return { id: 'telegram', label: 'Telegram', isDirectMedia: false };
  if (host.endsWith('dailymotion.com') || host === 'dai.ly') return { id: 'dailymotion', label: 'Dailymotion', isDirectMedia: false };

  return { id: 'web', label: host || 'Veb-havola', isDirectMedia: false };
}

function guessTitleFromUrl(rawUrl: string, fallback: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segment = parsed.pathname.split('/').filter(Boolean).pop() || '';
    const decoded = decodeURIComponent(segment).replace(/\.[a-z0-9]{2,5}$/i, '').trim();
    if (decoded && decoded.length >= 2) {
      return decoded.slice(0, 80);
    }
  } catch {
    // Fallback below
  }
  return fallback;
}

const DEFAULT_RENDER_ORIGIN = 'https://videodownloader-n0ds.onrender.com';

function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>([DEFAULT_RENDER_ORIGIN]);
  const rawList = [
    process.env.APP_URL || '',
    process.env.RENDER_EXTERNAL_URL || '',
    ...(process.env.ALLOWED_ORIGINS || '').split(','),
  ];
  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore invalid origin strings
    }
  }
  return origins;
}

const allowedOrigins = buildAllowedOrigins();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// Strict allowlist CORS for Render deployments and configured origins
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Range');
    res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges,Content-Range,Content-Length,Content-Disposition');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Lightweight health check for Render (never blocks on yt-dlp download)
app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true, status: 'up' });
});

// Health & capabilities
app.get('/api/capabilities', async (_req, res) => {
  await ensureYtDlpReady();
  const caps = detectCapabilities();
  res.json({
    ffmpeg: caps.ffmpeg,
    ffprobe: caps.ffprobe,
    ytDlp: caps.ytDlp,
    ytDlpStatus: getYtDlpStatus(),
    maxFileSizeMb: Math.round(MAX_FILE_BYTES / (1024 * 1024)),
    supportedFormats: ['mp3', 'mp4'],
    mp3Bitrates: ALLOWED_MP3_BITRATES,
    mp4Presets: ALLOWED_MP4_PRESETS,
  });
});

// Generate and serve a real sample MP4 video using FFmpeg
app.get('/api/sample-video', async (_req, res) => {
  try {
    const samplePath = resolveSafePath(JOB_TEMP_DIR, 'ovozformat-sample-clip.mp4');
    const isValidCached = fs.existsSync(samplePath) && fs.statSync(samplePath).size > 0;
    if (!isValidCached) {
      fs.rmSync(samplePath, { force: true });
      await generateSampleVideo(samplePath);
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', 'inline; filename="sinov-video.mp4"');
    res.sendFile(samplePath);
  } catch {
    res.status(500).json({ error: 'Sinov videosini yaratib bo‘lmadi.' });
  }
});

// SSRF-safe thumbnail image proxy so platform cover images always render cleanly
app.get('/api/thumbnail', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const syntax = validateExternalUrlSyntax(rawUrl);
  if (!syntax.ok) {
    res.status(400).end();
    return;
  }
  try {
    const { buffer, contentType } = await fetchSafeThumbnail(syntax.url.toString());
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buffer);
  } catch {
    res.status(404).end();
  }
});

// SSRF-safe stream preview proxy (supports HTTP Range requests for Chrome <video> seeking)
app.get('/api/stream-proxy/:token', async (req, res) => {
  const token = req.params.token;
  if (!isValidJobId(token)) {
    res.status(400).json({ error: 'Noto‘g‘ri oqim identifikatori.' });
    return;
  }
  const entry = getStreamProxyEntry(token);
  if (!entry) {
    res.status(404).json({ error: 'Oqim muddati tugagan. Havolani qayta tekshiring.' });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  req.on('close', () => controller.abort());

  try {
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const { response } = await fetchRemoteStreamWithSafeRedirects(entry.url, {
      rangeHeader,
      extraHeaders: entry.headers,
      signal: controller.signal,
    });

    if (!response.ok || !response.body) {
      res.status(response.status >= 400 ? response.status : 502).json({
        error: STREAM_BLOCKED_MESSAGE,
      });
      return;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      res.status(422).json({ error: STREAM_BLOCKED_MESSAGE });
      return;
    }

    res.status(response.status);
    res.setHeader(
      'Content-Type',
      contentType || (entry.streamType === 'hls' ? 'application/vnd.apple.mpegurl' : 'video/mp4')
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', response.headers.get('accept-ranges') || 'bytes');
    const contentLength = response.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    const nodeStream = Readable.fromWeb(response.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
    await pipeline(nodeStream, res);
  } catch {
    if (!res.headersSent) {
      res.status(502).json({ error: STREAM_BLOCKED_MESSAGE });
    }
  } finally {
    clearTimeout(timeout);
  }
});

// SSRF-safe stream attachment download proxy (solves CORS blocks on direct MP4 downloads)
app.get('/api/download-stream/:token', async (req, res) => {
  const token = req.params.token;
  if (!isValidJobId(token)) {
    res.status(400).json({ error: 'Noto‘g‘ri yuklash identifikatori.' });
    return;
  }
  const entry = getStreamProxyEntry(token);
  if (!entry) {
    res.status(404).json({ error: 'Yuklash havolasi muddati tugagan. Havolani qayta tekshiring.' });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  req.on('close', () => controller.abort());

  try {
    const { response } = await fetchRemoteStreamWithSafeRedirects(entry.url, {
      extraHeaders: entry.headers,
      signal: controller.signal,
    });

    if (!response.ok || !response.body) {
      res.status(response.status >= 400 ? response.status : 502).json({
        error: STREAM_BLOCKED_MESSAGE,
      });
      return;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      res.status(422).json({ error: STREAM_BLOCKED_MESSAGE });
      return;
    }

    const declaredLen = Number.parseInt(response.headers.get('content-length') || '0', 10);
    if (declaredLen > MAX_FILE_BYTES) {
      res.status(413).json({ error: 'Video hajmi 150 MB chegarasidan katta.' });
      return;
    }

    res.setHeader('Content-Type', contentType || 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${entry.downloadName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (declaredLen > 0) {
      res.setHeader('Content-Length', String(declaredLen));
    }

    let transferred = 0;
    const nodeStream = Readable.fromWeb(response.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
    nodeStream.on('data', (chunk: Buffer) => {
      transferred += chunk.length;
      if (transferred > MAX_FILE_BYTES) {
        controller.abort();
        nodeStream.destroy(new Error('File size limit exceeded'));
      }
    });
    await pipeline(nodeStream, res);
  } catch {
    if (!res.headersSent) {
      res.status(502).json({ error: STREAM_BLOCKED_MESSAGE });
    }
  } finally {
    clearTimeout(timeout);
  }
});

// Inspect external URL safely with real thumbnail, title, author & duration extraction
app.post('/api/inspect', async (req, res) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const syntax = validateExternalUrlSyntax(rawUrl);
  if (!syntax.ok) {
    res.status(400).json({ error: syntax.error });
    return;
  }

  const platform = identifyServerPlatform(syntax.url.toString());

  try {
    await assertSafeRemoteUrl(syntax.url.toString());
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Bu havolani tekshirib bo‘lmadi.',
    });
    return;
  }

  if (platform.isDirectMedia) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const headRes = await fetch(syntax.url.toString(), {
        method: 'HEAD',
        redirect: 'manual',
        signal: controller.signal,
      });
      const contentType = (headRes.headers.get('content-type') || '').toLowerCase();
      const lengthHeader = headRes.headers.get('content-length');
      const sizeBytes = lengthHeader ? Number.parseInt(lengthHeader, 10) : 0;

      if (contentType.includes('text/html')) {
        res.json({
          url: syntax.url.toString(),
          platform: platform.id,
          platformLabel: platform.label,
          canConvertDirectly: false,
          reasonCode: 'HTML_PAGE',
          message: 'Bu havola veb-sahifa sifatida javob berdi, video fayl emas.',
          suggestedTitle: guessTitleFromUrl(syntax.url.toString(), 'video'),
        });
        return;
      }

      const title = guessTitleFromUrl(syntax.url.toString(), 'video');
      const isHls = /\.m3u8(\?|$)/i.test(syntax.url.toString()) || contentType.includes('mpegurl');
      const streamEntry = registerStreamProxyEntry({
        url: syntax.url.toString(),
        title,
        streamType: isHls ? 'hls' : contentType.includes('mp4') || /\.mp4(\?|$)/i.test(syntax.url.toString()) ? 'mp4' : 'stream',
      });
      res.json({
        url: syntax.url.toString(),
        platform: platform.id,
        platformLabel: platform.label,
        canConvertDirectly: true,
        fileSizeBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : undefined,
        contentType: contentType || (isHls ? 'application/vnd.apple.mpegurl' : 'video/mp4'),
        suggestedTitle: title,
        title,
        streamUrl: syntax.url.toString(),
        streamProxyUrl: `/api/stream-proxy/${streamEntry.token}`,
        streamDownloadUrl: `/api/download-stream/${streamEntry.token}`,
        streamType: streamEntry.streamType,
        message: 'To‘g‘ridan-to‘g‘ri video oqimi tayyor. Ko‘rishingiz yoki MP4/MP3 qilib yuklab olishingiz mumkin.',
      });
    } catch {
      const title = guessTitleFromUrl(syntax.url.toString(), 'video');
      const isHls = /\.m3u8(\?|$)/i.test(syntax.url.toString());
      const streamEntry = registerStreamProxyEntry({
        url: syntax.url.toString(),
        title,
        streamType: isHls ? 'hls' : 'mp4',
      });
      res.json({
        url: syntax.url.toString(),
        platform: platform.id,
        platformLabel: platform.label,
        canConvertDirectly: true,
        suggestedTitle: title,
        title,
        streamUrl: syntax.url.toString(),
        streamProxyUrl: `/api/stream-proxy/${streamEntry.token}`,
        streamDownloadUrl: `/api/download-stream/${streamEntry.token}`,
        streamType: streamEntry.streamType,
        message: 'Havola tekshirildi. Video oqimi tayyor.',
      });
    } finally {
      clearTimeout(timer);
    }
    return;
  }

  // Extract real video metadata, playable stream URL, thumbnail, author & duration via yt-dlp + oEmbed + OpenGraph
  try {
    const meta = await inspectRemoteMediaMetadata(syntax.url.toString());
    const finalTitle = meta.title || guessTitleFromUrl(syntax.url.toString(), `${platform.label} video`);
    const finalPlatformLabel = meta.platformLabel || platform.label;
    const thumbnailProxyUrl = meta.thumbnail
      ? `/api/thumbnail?url=${encodeURIComponent(meta.thumbnail)}`
      : undefined;

    let streamProxyUrl: string | undefined;
    let streamDownloadUrl: string | undefined;
    if (meta.streamUrl) {
      const streamEntry = registerStreamProxyEntry({
        url: meta.streamUrl,
        title: finalTitle,
        streamType: meta.streamType || 'stream',
        headers: meta.streamHeaders,
      });
      streamProxyUrl = `/api/stream-proxy/${streamEntry.token}`;
      streamDownloadUrl = `/api/download-stream/${streamEntry.token}`;
    }

    res.json({
      url: syntax.url.toString(),
      platform: platform.id,
      platformLabel: finalPlatformLabel,
      canConvertDirectly: meta.canConvertDirectly,
      reasonCode: meta.reasonCode,
      suggestedTitle: finalTitle,
      title: finalTitle,
      uploader: meta.uploader,
      durationSec: meta.durationSec,
      thumbnail: meta.thumbnail,
      thumbnailProxyUrl,
      extractor: meta.extractor,
      streamUrl: meta.streamUrl,
      streamProxyUrl,
      streamDownloadUrl,
      streamType: meta.streamType,
      warningMessage: meta.warningMessage,
      message: meta.warningMessage
        ? meta.warningMessage
        : meta.canConvertDirectly
          ? `${finalPlatformLabel} videosi tayyor. Pleyerda ko‘ring yoki yuklab oling.`
          : STREAM_BLOCKED_MESSAGE,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Havolani tahlil qilib bo‘lmadi.',
    });
  }
});

// Probe an uploaded file immediately before starting conversion
app.post('/api/probe', (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Faylni yuklab bo‘lmadi.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Iltimos, video yoki audio fayl tanlang.' });
      return;
    }
    try {
      const info = await probeMediaFile(req.file.path);
      res.json({
        info,
        fileName: req.file.originalname,
      });
    } catch (probeErr) {
      res.status(400).json({
        error: probeErr instanceof Error ? probeErr.message : 'Faylni tahlil qilib bo‘lmadi.',
      });
    } finally {
      try {
        fs.rmSync(req.file.path, { force: true });
      } catch {
        // ignore
      }
    }
  });
});

// Start conversion from uploaded file
app.post('/api/convert-upload', (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Fayl hajmi 150 MB chegarasidan oshdi.' });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Faylni yuklab bo‘lmadi.' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'Iltimos, aylantirish uchun video yoki audio fayl tanlang.' });
      return;
    }

    const format = parseFormat(req.body?.format);
    const mp3Bitrate = parseMp3Bitrate(req.body?.mp3Bitrate);
    const mp4Preset = parseMp4Preset(req.body?.mp4Preset);
    const trimStartSec = parseOptionalSeconds(req.body?.trimStartSec);
    const trimEndSec = parseOptionalSeconds(req.body?.trimEndSec);
    const sourceType = req.body?.sourceType === 'sample' ? 'sample' : 'upload';

    if (trimStartSec !== undefined && trimEndSec !== undefined && trimEndSec <= trimStartSec) {
      fs.rmSync(req.file.path, { force: true });
      res.status(400).json({ error: 'Kesish tugash vaqti boshlanish vaqtidan katta bo‘lishi kerak.' });
      return;
    }

    const baseTitle = path.basename(req.file.originalname || 'video', path.extname(req.file.originalname || '')).slice(0, 80) || 'video';
    const job = createJobRecord({
      sourceType,
      sourceTitle: baseTitle,
      sourcePlatform: sourceType === 'sample' ? 'Sinov videosi' : 'Yuklangan fayl',
      format,
      mp3Bitrate,
      mp4Preset,
      trimStartSec,
      trimEndSec,
      inputPath: req.file.path,
    });

    res.status(202).json(serializeJob(job));

    void runConversionJob(job.id, false);
  });
});

// Start conversion from external URL
app.post('/api/convert-url', async (req, res) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const syntax = validateExternalUrlSyntax(rawUrl);
  if (!syntax.ok) {
    res.status(400).json({ error: syntax.error });
    return;
  }

  const platform = identifyServerPlatform(syntax.url.toString());
  if (!platform.isDirectMedia) {
    const ytRunner = await ensureYtDlpReady();
    if (!ytRunner) {
      res.status(422).json({
        error: `${platform.label} havolasidan yuklash uchun kerakli yuklovchi komponent ishga tushmadi. To‘g‘ridan-to‘g‘ri .mp4/.webm havolasini kiriting yoki videoni fayl sifatida yuklang.`,
        reasonCode: 'PLATFORM_EXTRACTOR_UNAVAILABLE',
      });
      return;
    }
  }

  try {
    await assertSafeRemoteUrl(syntax.url.toString());
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Bu havoladan yuklab bo‘lmadi.',
    });
    return;
  }

  const format = parseFormat(req.body?.format);
  const mp3Bitrate = parseMp3Bitrate(req.body?.mp3Bitrate);
  const mp4Preset = parseMp4Preset(req.body?.mp4Preset);
  const trimStartSec = parseOptionalSeconds(req.body?.trimStartSec);
  const trimEndSec = parseOptionalSeconds(req.body?.trimEndSec);

  if (trimStartSec !== undefined && trimEndSec !== undefined && trimEndSec <= trimStartSec) {
    res.status(400).json({ error: 'Kesish tugash vaqti boshlanish vaqtidan katta bo‘lishi kerak.' });
    return;
  }

  const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
  const title = rawTitle || guessTitleFromUrl(syntax.url.toString(), `${platform.label} media`);
  const job = createJobRecord({
    sourceType: 'url',
    sourceTitle: title,
    sourcePlatform: platform.label,
    sourceUrl: syntax.url.toString(),
    format,
    mp3Bitrate,
    mp4Preset,
    trimStartSec,
    trimEndSec,
  });

  res.status(202).json(serializeJob(job));

  void runConversionJob(job.id, !platform.isDirectMedia);
});

// Get job status
app.get('/api/jobs/:id', (req, res) => {
  const id = req.params.id;
  if (!isValidJobId(id)) {
    res.status(400).json({ error: 'Noto‘g‘ri topshiriq identifikatori.' });
    return;
  }
  const job = getJob(id);
  if (!job) {
    res.status(404).json({ error: 'Topshiriq topilmadi yoki muddati tugagan.' });
    return;
  }
  res.json(serializeJob(job));
});

// Stream converted media inline for preview player (supports HTTP Range requests via sendFile)
app.get('/api/jobs/:id/stream', (req, res) => {
  const id = req.params.id;
  if (!isValidJobId(id)) {
    res.status(400).json({ error: 'Noto‘g‘ri topshiriq identifikatori.' });
    return;
  }
  const job = getJob(id);
  if (!job || job.status !== 'completed' || !job.outputPath || !fs.existsSync(job.outputPath)) {
    res.status(404).json({ error: 'Tayyor fayl topilmadi yoki muddati tugagan.' });
    return;
  }
  const resolved = path.resolve(job.outputPath);
  if (!resolved.startsWith(path.resolve(JOB_TEMP_DIR) + path.sep)) {
    res.status(403).json({ error: 'Ruxsat etilmagan fayl.' });
    return;
  }

  res.setHeader('Content-Type', job.format === 'mp3' ? 'audio/mpeg' : 'video/mp4');
  res.setHeader('Content-Disposition', `inline; filename="${job.downloadName}"`);
  res.sendFile(resolved);
});

// Download converted media as attachment
app.get('/api/jobs/:id/download', (req, res) => {
  const id = req.params.id;
  if (!isValidJobId(id)) {
    res.status(400).json({ error: 'Noto‘g‘ri topshiriq identifikatori.' });
    return;
  }
  const job = getJob(id);
  if (!job || job.status !== 'completed' || !job.outputPath || !fs.existsSync(job.outputPath)) {
    res.status(404).json({ error: 'Tayyor fayl topilmadi yoki muddati tugagan.' });
    return;
  }
  const resolved = path.resolve(job.outputPath);
  if (!resolved.startsWith(path.resolve(JOB_TEMP_DIR) + path.sep)) {
    res.status(403).json({ error: 'Ruxsat etilmagan fayl.' });
    return;
  }

  res.setHeader('Content-Type', job.format === 'mp3' ? 'audio/mpeg' : 'video/mp4');
  res.setHeader('Content-Disposition', `attachment; filename="${job.downloadName}"`);
  res.sendFile(resolved);
});

// Cancel or delete job
app.delete('/api/jobs/:id', (req, res) => {
  const id = req.params.id;
  if (!isValidJobId(id)) {
    res.status(400).json({ error: 'Noto‘g‘ri topshiriq identifikatori.' });
    return;
  }
  const deleted = cancelAndRemoveJob(id);
  if (!deleted) {
    res.status(404).json({ error: 'Topshiriq topilmadi.' });
    return;
  }
  res.json({ ok: true });
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API manzili topilmadi.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const host = process.env.HOST || '0.0.0.0';
  const server = app.listen(PORT, host, () => {
    const caps = detectCapabilities();
    const publicUrl = process.env.RENDER_EXTERNAL_URL || process.env.APP_URL || `http://localhost:${PORT}`;
    console.log(`OvozFormat server running on ${publicUrl} (port=${PORT}, ffmpeg=${caps.ffmpeg}, yt-dlp=${caps.ytDlp})`);
    if (!caps.ytDlp) {
      void ensureYtDlpReady().then((runner) => {
        console.log(`yt-dlp bootstrap finished: available=${Boolean(runner)}`);
      });
    }
  });

  const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down gracefully...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void startServer();
