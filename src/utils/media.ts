import type { HistoryEntry, InspectUrlResult, Mp3Bitrate, Mp4Preset, OutputFormat } from '../types/media';

export interface PlatformDetection {
  id: string;
  label: string;
  isDirectMedia: boolean;
  isValidHttpUrl: boolean;
  videoId?: string;
}

export const MP3_BITRATE_OPTIONS: Array<{ value: Mp3Bitrate; label: string; hint: string }> = [
  { value: 128, label: '128 kbps', hint: 'Yengil · Podkast' },
  { value: 192, label: '192 kbps', hint: 'Optimal · Tavsiya' },
  { value: 256, label: '256 kbps', hint: 'Yuqori · Musiqa' },
  { value: 320, label: '320 kbps', hint: 'Maksimal · Studiya' },
];

export const MP4_PRESET_OPTIONS: Array<{ value: Mp4Preset; label: string; hint: string }> = [
  { value: 'original', label: 'Asl o‘lcham', hint: 'Minimal yo‘qotish · H.264' },
  { value: '1080p', label: '1080p Full HD', hint: 'Katta ekranlar uchun tiniq' },
  { value: '720p', label: '720p HD', hint: 'Sifat va hajm muvozanati' },
  { value: '480p', label: '480p SD', hint: 'Telegram va tezkor ulashish' },
  { value: '360p', label: '360p Tez', hint: 'Eng kichik fayl hajmi' },
];

export function detectPlatform(rawUrl: string): PlatformDetection {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { id: 'empty', label: '', isDirectMedia: false, isValidHttpUrl: false };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { id: 'invalid', label: 'Noto‘g‘ri havola', isDirectMedia: false, isValidHttpUrl: false };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { id: 'invalid', label: 'Faqat http:// yoki https://', isDirectMedia: false, isValidHttpUrl: false };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const pathname = parsed.pathname;

  if (/\.(mp4|webm|mov|mkv|avi|flv|m4v|3gp|mp3|m4a|wav|ogg|aac|m3u8)$/i.test(pathname)) {
    return { id: 'direct', label: 'To‘g‘ridan-to‘g‘ri media fayl', isDirectMedia: true, isValidHttpUrl: true };
  }

  if (host === 'youtu.be' || host.endsWith('youtube.com')) {
    let videoId: string | undefined;
    if (host === 'youtu.be') {
      videoId = pathname.split('/').filter(Boolean)[0];
    } else if (pathname.startsWith('/shorts/')) {
      videoId = pathname.split('/')[2];
    } else {
      videoId = parsed.searchParams.get('v') || undefined;
    }
    return { id: 'youtube', label: 'YouTube', isDirectMedia: false, isValidHttpUrl: true, videoId };
  }

  if (host.endsWith('tiktok.com')) {
    const match = pathname.match(/\/video\/(\d+)/);
    return { id: 'tiktok', label: 'TikTok', isDirectMedia: false, isValidHttpUrl: true, videoId: match?.[1] };
  }

  if (host.endsWith('instagram.com')) {
    const match = pathname.match(/\/(?:reel|reels|p|tv)\/([^/]+)/);
    return { id: 'instagram', label: 'Instagram', isDirectMedia: false, isValidHttpUrl: true, videoId: match?.[1] };
  }

  if (host.endsWith('facebook.com') || host === 'fb.watch') {
    return { id: 'facebook', label: 'Facebook', isDirectMedia: false, isValidHttpUrl: true };
  }

  if (host.endsWith('vimeo.com')) {
    const match = pathname.match(/\/(\d+)/);
    return { id: 'vimeo', label: 'Vimeo', isDirectMedia: false, isValidHttpUrl: true, videoId: match?.[1] };
  }

  if (host === 'x.com' || host.endsWith('twitter.com')) {
    const match = pathname.match(/\/status\/(\d+)/);
    return { id: 'x', label: 'X (Twitter)', isDirectMedia: false, isValidHttpUrl: true, videoId: match?.[1] };
  }

  if (host.endsWith('t.me') || host.endsWith('telegram.me') || host === 't.me') {
    return { id: 'telegram', label: 'Telegram', isDirectMedia: false, isValidHttpUrl: true };
  }

  if (host.endsWith('soundcloud.com')) {
    return { id: 'soundcloud', label: 'SoundCloud', isDirectMedia: false, isValidHttpUrl: true };
  }

  if (host.endsWith('reddit.com') || host === 'v.redd.it') {
    return { id: 'reddit', label: 'Reddit', isDirectMedia: false, isValidHttpUrl: true };
  }

  if (host.endsWith('twitch.tv')) {
    return { id: 'twitch', label: 'Twitch', isDirectMedia: false, isValidHttpUrl: true };
  }

  if (host.endsWith('pinterest.com') || host === 'pin.it') {
    return { id: 'pinterest', label: 'Pinterest', isDirectMedia: false, isValidHttpUrl: true };
  }

  if (host.endsWith('vk.com') || host.endsWith('vkvideo.ru')) {
    return { id: 'vk', label: 'VK Video', isDirectMedia: false, isValidHttpUrl: true };
  }

  if (host.endsWith('ok.ru')) {
    return { id: 'ok', label: 'OK.ru', isDirectMedia: false, isValidHttpUrl: true };
  }

  if (host.endsWith('bilibili.com') || host === 'b23.tv') {
    return { id: 'bilibili', label: 'Bilibili', isDirectMedia: false, isValidHttpUrl: true };
  }

  if (host.endsWith('dailymotion.com') || host === 'dai.ly') {
    const match = pathname.match(/\/video\/([a-z0-9]+)/i);
    return { id: 'dailymotion', label: 'Dailymotion', isDirectMedia: false, isValidHttpUrl: true, videoId: match?.[1] };
  }

  return { id: 'web', label: host || 'Veb-havola', isDirectMedia: false, isValidHttpUrl: true };
}

export function getInstantThumbnailPreview(rawUrl: string): string | null {
  const detected = detectPlatform(rawUrl);
  if (!detected.isValidHttpUrl) return null;
  if (detected.id === 'youtube' && detected.videoId) {
    const safeId = detected.videoId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (safeId.length >= 6) {
      return `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`;
    }
  }
  return null;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function parseTimecode(input: string): number | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const val = Number.parseFloat(trimmed);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every((p) => /^\d+(\.\d+)?$/.test(p))) return null;

  const nums = parts.map((p) => Number.parseFloat(p));
  if (parts.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return m * 60 + s;
  }

  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

export function validateTrimRange(
  startInput: string,
  endInput: string,
  durationSec?: number
): { valid: true; startSec?: number; endSec?: number } | { valid: false; error: string } {
  const startRaw = startInput.trim();
  const endRaw = endInput.trim();

  if (!startRaw && !endRaw) {
    return { valid: true };
  }

  const startSec = startRaw ? parseTimecode(startRaw) : undefined;
  const endSec = endRaw ? parseTimecode(endRaw) : undefined;

  if (startRaw && startSec === null) {
    return { valid: false, error: 'Boshlanish vaqti noto‘g‘ri. Masalan: 00:02 yoki 01:15.' };
  }
  if (endRaw && endSec === null) {
    return { valid: false, error: 'Tugash vaqti noto‘g‘ri. Masalan: 00:06 yoki 02:30.' };
  }

  const effectiveStart = typeof startSec === 'number' ? startSec : 0;
  const effectiveEnd = typeof endSec === 'number' ? endSec : undefined;

  if (typeof durationSec === 'number' && durationSec > 0) {
    if (effectiveStart >= durationSec) {
      return { valid: false, error: `Boshlanish vaqti ${formatDuration(durationSec)} dan kichik bo‘lishi kerak.` };
    }
    if (effectiveEnd !== undefined && effectiveEnd > durationSec + 0.5) {
      return { valid: false, error: `Tugash vaqti video davomiyligidan (${formatDuration(durationSec)}) oshmasligi kerak.` };
    }
  }

  if (effectiveEnd !== undefined && effectiveEnd <= effectiveStart) {
    return { valid: false, error: 'Tugash vaqti boshlanish vaqtidan katta bo‘lishi kerak.' };
  }

  return { valid: true, startSec: typeof startSec === 'number' ? startSec : undefined, endSec: effectiveEnd };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function estimateOutputSizeBytes(params: {
  durationSec: number;
  format: OutputFormat;
  mp3Bitrate: Mp3Bitrate;
  mp4Preset: Mp4Preset;
  sourceSizeBytes?: number;
}): number {
  const duration = Math.max(0, params.durationSec);
  if (duration <= 0) return 0;

  if (params.format === 'mp3') {
    return Math.round((params.mp3Bitrate * 1000 * duration) / 8);
  }

  if (params.mp4Preset === 'original' && params.sourceSizeBytes && params.sourceSizeBytes > 0) {
    return Math.round(params.sourceSizeBytes * 0.92);
  }

  const videoKbpsMap: Record<Mp4Preset, number> = {
    original: 3200,
    '1080p': 3800,
    '720p': 2000,
    '480p': 1000,
    '360p': 600,
  };
  const totalKbps = videoKbpsMap[params.mp4Preset] + 128;
  return Math.round((totalKbps * 1000 * duration) / 8);
}

export function getQualityLabel(format: OutputFormat, mp3Bitrate: Mp3Bitrate, mp4Preset: Mp4Preset): string {
  if (format === 'mp3') {
    return `${mp3Bitrate} kbps`;
  }
  const match = MP4_PRESET_OPTIONS.find((item) => item.value === mp4Preset);
  return match ? match.label : mp4Preset;
}

export function formatRelativeDateUz(timestamp: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return 'Hozirgina';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} daq oldin`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} soat oldin`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} kun oldin`;
  return new Date(timestamp).toLocaleDateString('uz-UZ', {
    day: '2-digit',
    month: 'short',
  });
}

export interface NewYearCountdown {
  targetYear: number;
  days: number;
  hours: number;
  minutes: number;
  isNewYearWindow: boolean;
  label: string;
}

export function getNewYearCountdown(now: Date = new Date()): NewYearCountdown {
  const year = now.getFullYear();
  const month = now.getMonth(); // 0 = Jan, 11 = Dec
  const date = now.getDate();

  // From Jan 1 through Jan 7, celebrate the fresh New Year directly
  if (month === 0 && date <= 7) {
    return {
      targetYear: year,
      days: 0,
      hours: 0,
      minutes: 0,
      isNewYearWindow: true,
      label: `Yangi ${year}-yil muborak!`,
    };
  }

  const targetYear = year + 1;
  const target = new Date(targetYear, 0, 1, 0, 0, 0, 0);
  const diffMs = Math.max(0, target.getTime() - now.getTime());
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  const label =
    days > 0
      ? `Yangi ${targetYear}-yilga ${days} kun ${hours} soat qoldi`
      : hours > 0
        ? `Yangi ${targetYear}-yilga ${hours} soat ${minutes} daqiqa qoldi`
        : `Yangi ${targetYear}-yilga ${minutes} daqiqa qoldi`;

  return {
    targetYear,
    days,
    hours,
    minutes,
    isNewYearWindow: false,
    label,
  };
}


export function filterHistory(
  entries: HistoryEntry[],
  formatFilter: 'all' | OutputFormat,
  query: string
): HistoryEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (formatFilter !== 'all' && entry.format !== formatFilter) return false;
    if (!q) return true;
    return (
      entry.sourceTitle.toLowerCase().includes(q) ||
      entry.sourcePlatform.toLowerCase().includes(q) ||
      entry.qualityLabel.toLowerCase().includes(q) ||
      entry.downloadName.toLowerCase().includes(q)
    );
  });
}

export function isSafeExternalHref(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export interface PlatformEmbedInfo {
  embedUrl: string;
  label: string;
}

export function getPlatformEmbedUrl(
  rawUrl: string | undefined,
  currentHostname?: string
): PlatformEmbedInfo | null {
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  const path = parsed.pathname;

  // YouTube
  if (host === 'youtu.be' || host.endsWith('youtube.com')) {
    let id = '';
    if (host === 'youtu.be') {
      id = path.split('/').filter(Boolean)[0] || '';
    } else if (path.startsWith('/shorts/') || path.startsWith('/embed/') || path.startsWith('/live/')) {
      id = path.split('/')[2] || '';
    } else {
      id = parsed.searchParams.get('v') || '';
    }
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
    if (safeId.length >= 6 && safeId.length <= 20) {
      return {
        embedUrl: `https://www.youtube-nocookie.com/embed/${safeId}?rel=0&modestbranding=1&autoplay=1&mute=1`,
        label: 'YouTube pleyeri',
      };
    }
  }

  // Vimeo
  if (host.endsWith('vimeo.com')) {
    const match = path.match(/\/(\d{5,15})/);
    if (match?.[1]) {
      return {
        embedUrl: `https://player.vimeo.com/video/${match[1]}?autoplay=1&muted=1`,
        label: 'Vimeo pleyeri',
      };
    }
  }

  // Dailymotion
  if (host.endsWith('dailymotion.com') || host === 'dai.ly') {
    const match =
      host === 'dai.ly'
        ? path.match(/^\/([a-zA-Z0-9]{4,16})/)
        : path.match(/\/video\/([a-zA-Z0-9]{4,16})/);
    if (match?.[1]) {
      return {
        embedUrl: `https://www.dailymotion.com/embed/video/${match[1]}?autoplay=1&mute=1`,
        label: 'Dailymotion pleyeri',
      };
    }
  }

  // TikTok
  if (host.endsWith('tiktok.com')) {
    const match = path.match(/\/video\/(\d{6,25})/);
    if (match?.[1]) {
      return {
        embedUrl: `https://www.tiktok.com/embed/v2/${match[1]}`,
        label: 'TikTok pleyeri',
      };
    }
  }

  // VK Video
  if (host.endsWith('vk.com') || host.endsWith('vkvideo.ru')) {
    const match = path.match(/video(-?\d+)_(\d+)/);
    if (match?.[1] && match?.[2]) {
      return {
        embedUrl: `https://vk.com/video_ext.php?oid=${match[1]}&id=${match[2]}`,
        label: 'VK pleyeri',
      };
    }
  }

  // OK.ru
  if (host.endsWith('ok.ru')) {
    const match = path.match(/\/video\/(\d{5,20})/);
    if (match?.[1]) {
      return {
        embedUrl: `https://ok.ru/videoembed/${match[1]}`,
        label: 'OK.ru pleyeri',
      };
    }
  }

  // SoundCloud
  if (host.endsWith('soundcloud.com') && path.split('/').filter(Boolean).length >= 2) {
    return {
      embedUrl: `https://w.soundcloud.com/player/?url=${encodeURIComponent(parsed.toString())}&auto_play=false&visual=true`,
      label: 'SoundCloud pleyeri',
    };
  }

  // Bilibili
  if (host.endsWith('bilibili.com')) {
    const match = path.match(/\/video\/(BV[a-zA-Z0-9]{6,20})/i);
    if (match?.[1]) {
      return {
        embedUrl: `https://player.bilibili.com/player.html?bvid=${match[1]}&high_quality=1&autoplay=0`,
        label: 'Bilibili pleyeri',
      };
    }
  }

  // Streamable
  if (host.endsWith('streamable.com')) {
    const match = path.match(/^\/([a-zA-Z0-9]{4,16})/);
    if (match?.[1]) {
      return {
        embedUrl: `https://streamable.com/e/${match[1]}`,
        label: 'Streamable pleyeri',
      };
    }
  }

  // Twitch VOD
  if (host.endsWith('twitch.tv') && currentHostname) {
    const match = path.match(/\/videos\/(\d{5,20})/);
    const safeHost = currentHostname.replace(/[^a-zA-Z0-9.-]/g, '');
    if (match?.[1] && safeHost) {
      return {
        embedUrl: `https://player.twitch.tv/?video=${match[1]}&parent=${encodeURIComponent(safeHost)}&autoplay=false`,
        label: 'Twitch pleyeri',
      };
    }
  }

  return null;
}

export const DEFAULT_RENDER_BACKEND_URL = 'https://videodownloader-n0ds.onrender.com';

export const STREAM_BLOCKED_COPY =
  "Ushbu platforma oqimni serverdan to'g'ridan-to'g'ri bermadi";

export interface RemoteVideoInfoPayload {
  title?: string;
  thumbnail?: string | null;
  duration?: number | null;
  stream_url?: string | null;
  ext?: string | null;
  is_hls?: boolean;
  extractor?: string | null;
  webpage_url?: string | null;
  detail?: string;
  error?: string;
}

export function getRenderBackendBaseUrl(envOverride?: string): string {
  const candidate = (envOverride || '').trim();
  const raw = candidate || DEFAULT_RENDER_BACKEND_URL;
  if (!isSafeExternalHref(raw)) {
    return DEFAULT_RENDER_BACKEND_URL;
  }
  return raw.replace(/\/+$/, '');
}

export function buildBlockedInspectResult(
  rawUrl: string,
  options?: {
    reasonCode?: string;
    message?: string;
    title?: string;
    thumbnail?: string;
  }
): InspectUrlResult {
  const detected = detectPlatform(rawUrl);
  const customMessage = (options?.message || '').trim();
  const finalMessage =
    customMessage && /bermadi/i.test(customMessage)
      ? customMessage
      : STREAM_BLOCKED_COPY;

  return {
    url: rawUrl,
    platform: detected.id,
    platformLabel: detected.label || 'Veb-havola',
    canConvertDirectly: false,
    reasonCode: options?.reasonCode || 'STREAM_BLOCKED',
    suggestedTitle: options?.title || `${detected.label || 'Video'} video`,
    title: options?.title,
    thumbnail: isSafeExternalHref(options?.thumbnail) ? options?.thumbnail : undefined,
    warningMessage: finalMessage,
    message: finalMessage,
  };
}

export function mapRemoteInfoToInspectResult(
  rawUrl: string,
  status: number,
  payload: RemoteVideoInfoPayload | null
): InspectUrlResult {
  const detected = detectPlatform(rawUrl);
  const title = typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim() : undefined;
  const thumbnail =
    typeof payload?.thumbnail === 'string' && isSafeExternalHref(payload.thumbnail)
      ? payload.thumbnail
      : undefined;
  const detail =
    typeof payload?.detail === 'string' && payload.detail.trim()
      ? payload.detail.trim()
      : typeof payload?.error === 'string' && payload.error.trim()
        ? payload.error.trim()
        : '';

  const streamUrl =
    typeof payload?.stream_url === 'string' && isSafeExternalHref(payload.stream_url)
      ? payload.stream_url
      : undefined;

  if (status >= 200 && status < 300 && streamUrl) {
    const extLower = (payload?.ext || '').toLowerCase();
    const isHls = Boolean(payload?.is_hls) || /\.m3u8(\?|$)/i.test(streamUrl) || extLower === 'm3u8';
    const isMp4 = !isHls && (/\.mp4(\?|$)/i.test(streamUrl) || extLower === 'mp4');
    const webpageUrl =
      typeof payload?.webpage_url === 'string' && isSafeExternalHref(payload.webpage_url)
        ? payload.webpage_url
        : rawUrl;
    const durationSec =
      typeof payload?.duration === 'number' && Number.isFinite(payload.duration) && payload.duration > 0
        ? payload.duration
        : undefined;

    return {
      url: webpageUrl,
      platform: detected.id,
      platformLabel: payload?.extractor || detected.label || 'Veb-havola',
      canConvertDirectly: true,
      suggestedTitle: title || `${detected.label || 'Video'} video`,
      title,
      durationSec,
      thumbnail,
      extractor: payload?.extractor || undefined,
      streamUrl,
      streamType: isHls ? 'hls' : isMp4 ? 'mp4' : 'stream',
      message: isHls
        ? 'HLS oqimi topildi. Quyida ko‘rish yoki yuklab olishingiz mumkin.'
        : 'Video oqimi tayyor. Quyida ko‘rish yoki yuklab olishingiz mumkin.',
    };
  }

  const reasonCode =
    status === 410
      ? 'HTTP_410'
      : status === 403
        ? 'FORBIDDEN'
        : status === 401
          ? 'LOGIN_REQUIRED'
          : 'STREAM_BLOCKED';

  const isInvalidInput = status === 400 && detail && !/bermadi/i.test(detail);

  return buildBlockedInspectResult(rawUrl, {
    reasonCode,
    message: isInvalidInput ? detail : detail || STREAM_BLOCKED_COPY,
    title,
    thumbnail,
  });
}

