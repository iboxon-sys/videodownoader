import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RENDER_BACKEND_URL,
  STREAM_BLOCKED_COPY,
  buildBlockedInspectResult,
  detectPlatform,
  estimateOutputSizeBytes,
  filterHistory,
  formatBytes,
  formatDuration,
  getInstantThumbnailPreview,
  getNewYearCountdown,
  getRenderBackendBaseUrl,
  mapRemoteInfoToInspectResult,
  parseTimecode,
  validateTrimRange,
} from './media';

test('detectPlatform recognizes major video platforms and direct links', () => {
  const yt = detectPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(yt.id, 'youtube');
  assert.equal(yt.label, 'YouTube');
  assert.equal(yt.videoId, 'dQw4w9WgXcQ');
  assert.equal(yt.isDirectMedia, false);

  const ytShort = detectPlatform('https://youtu.be/abc12345');
  assert.equal(ytShort.id, 'youtube');
  assert.equal(ytShort.videoId, 'abc12345');

  const shorts = detectPlatform('https://youtube.com/shorts/xyz987');
  assert.equal(shorts.id, 'youtube');
  assert.equal(shorts.videoId, 'xyz987');

  const tt = detectPlatform('https://www.tiktok.com/@creator/video/71234567890');
  assert.equal(tt.id, 'tiktok');
  assert.equal(tt.videoId, '71234567890');

  const ig = detectPlatform('https://www.instagram.com/reel/C8abcdef/');
  assert.equal(ig.id, 'instagram');
  assert.equal(ig.videoId, 'C8abcdef');

  const dm = detectPlatform('https://www.dailymotion.com/video/x84sh87');
  assert.equal(dm.id, 'dailymotion');
  assert.equal(dm.videoId, 'x84sh87');

  const sc = detectPlatform('https://soundcloud.com/artist/track');
  assert.equal(sc.id, 'soundcloud');

  const vk = detectPlatform('https://vk.com/video-12345_67890');
  assert.equal(vk.id, 'vk');

  const direct = detectPlatform('https://cdn.example.com/clips/intro.mp4?token=123');
  assert.equal(direct.id, 'direct');
  assert.equal(direct.isDirectMedia, true);

  const invalid = detectPlatform('javascript:alert(1)');
  assert.equal(invalid.isValidHttpUrl, false);
});

test('getInstantThumbnailPreview returns immediate YouTube cover URL only for valid YouTube links', () => {
  assert.equal(
    getInstantThumbnailPreview('https://www.youtube.com/watch?v=jNQXAC9IVRw'),
    'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg'
  );
  assert.equal(
    getInstantThumbnailPreview('https://youtu.be/jNQXAC9IVRw'),
    'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg'
  );
  assert.equal(getInstantThumbnailPreview('https://example.com/video.mp4'), null);
  assert.equal(getInstantThumbnailPreview('javascript:alert(1)'), null);
});

test('formatDuration and parseTimecode convert accurately', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(65), '01:05');
  assert.equal(formatDuration(3661), '1:01:01');

  assert.equal(parseTimecode('45'), 45);
  assert.equal(parseTimecode('01:30'), 90);
  assert.equal(parseTimecode('1:02:03'), 3723);
  assert.equal(parseTimecode('01:75'), null);
  assert.equal(parseTimecode('abc'), null);
});

test('validateTrimRange catches invalid ordering and out-of-bounds times', () => {
  assert.deepEqual(validateTrimRange('', '', 10), { valid: true });
  assert.deepEqual(validateTrimRange('00:01', '00:05', 10), { valid: true, startSec: 1, endSec: 5 });

  const inverted = validateTrimRange('00:06', '00:02', 10);
  assert.equal(inverted.valid, false);

  const over = validateTrimRange('00:01', '00:30', 10);
  assert.equal(over.valid, false);

  const badFormat = validateTrimRange('xx:yy', '', 10);
  assert.equal(badFormat.valid, false);
});

test('formatBytes and estimateOutputSizeBytes produce sensible values', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');

  const mp3Size = estimateOutputSizeBytes({
    durationSec: 60,
    format: 'mp3',
    mp3Bitrate: 192,
    mp4Preset: '720p',
  });
  assert.equal(mp3Size, 1_440_000);
});

test('filterHistory filters by format and search query', () => {
  const sample = [
    {
      id: '1',
      sourceTitle: 'Konsert live',
      sourcePlatform: 'Yuklangan fayl',
      format: 'mp3' as const,
      qualityLabel: '320 kbps',
      durationSec: 120,
      fileSizeBytes: 4800000,
      downloadName: 'konsert-live.mp3',
      downloadUrl: '/api/jobs/1/download',
      streamUrl: '/api/jobs/1/stream',
      createdAt: 1000,
    },
    {
      id: '2',
      sourceTitle: 'Sayohat lavhasi',
      sourcePlatform: 'Sinov videosi',
      format: 'mp4' as const,
      qualityLabel: '720p HD',
      durationSec: 8,
      fileSizeBytes: 1200000,
      downloadName: 'sayohat-lavhasi.mp4',
      downloadUrl: '/api/jobs/2/download',
      streamUrl: '/api/jobs/2/stream',
      createdAt: 2000,
    },
  ];

  assert.equal(filterHistory(sample, 'all', '').length, 2);
  assert.equal(filterHistory(sample, 'mp3', '').length, 1);
  assert.equal(filterHistory(sample, 'mp4', 'sayohat').length, 1);
  assert.equal(filterHistory(sample, 'mp3', 'sayohat').length, 0);
});

test('getNewYearCountdown calculates remaining days and New Year window accurately', () => {
  const before = getNewYearCountdown(new Date(2026, 11, 28, 22, 0, 0));
  assert.equal(before.targetYear, 2027);
  assert.equal(before.isNewYearWindow, false);
  assert.equal(before.days, 3);
  assert.equal(before.hours, 2);
  assert.equal(before.label, 'Yangi 2027-yilga 3 kun 2 soat qoldi');

  const nyDay = getNewYearCountdown(new Date(2027, 0, 2, 12, 0, 0));
  assert.equal(nyDay.isNewYearWindow, true);
  assert.equal(nyDay.label, 'Yangi 2027-yil muborak!');
});

test('getRenderBackendBaseUrl defaults to Render URL and trims trailing slashes', () => {
  assert.equal(getRenderBackendBaseUrl(), DEFAULT_RENDER_BACKEND_URL);
  assert.equal(getRenderBackendBaseUrl('  https://example.onrender.com/// '), 'https://example.onrender.com');
  assert.equal(getRenderBackendBaseUrl('javascript:alert(1)'), DEFAULT_RENDER_BACKEND_URL);
});

test('mapRemoteInfoToInspectResult maps MP4, HLS, and 410/403/block responses', () => {
  const mp4 = mapRemoteInfoToInspectResult('https://example.com/watch/1', 200, {
    title: 'Test MP4',
    thumbnail: 'https://cdn.example.com/thumb.jpg',
    duration: 42,
    stream_url: 'https://cdn.example.com/video.mp4',
    ext: 'mp4',
    is_hls: false,
    webpage_url: 'https://example.com/watch/1',
  });
  assert.equal(mp4.canConvertDirectly, true);
  assert.equal(mp4.streamType, 'mp4');
  assert.equal(mp4.streamUrl, 'https://cdn.example.com/video.mp4');
  assert.equal(mp4.durationSec, 42);
  assert.equal(mp4.thumbnail, 'https://cdn.example.com/thumb.jpg');

  const hls = mapRemoteInfoToInspectResult('https://example.com/live/2', 200, {
    title: 'Test HLS',
    stream_url: 'https://cdn.example.com/playlist.m3u8?token=abc',
    ext: 'm3u8',
    is_hls: true,
  });
  assert.equal(hls.canConvertDirectly, true);
  assert.equal(hls.streamType, 'hls');

  for (const status of [410, 403, 422, 502]) {
    const blocked = mapRemoteInfoToInspectResult('https://example.com/private/3', status, {
      detail: 'HTTP Error 410: Gone',
    });
    assert.equal(blocked.canConvertDirectly, false);
    assert.equal(blocked.url, 'https://example.com/private/3');
    assert.match(blocked.message, /Ushbu platforma oqimni serverdan to'g'ridan-to'g'ri bermadi/i);
    assert.doesNotMatch(blocked.message, /fayl sifatida yuklang/i);
  }

  const netBlocked = buildBlockedInspectResult('https://example.com/net/4');
  assert.equal(netBlocked.canConvertDirectly, false);
  assert.equal(netBlocked.message, STREAM_BLOCKED_COPY);
  assert.equal(netBlocked.url, 'https://example.com/net/4');
});


