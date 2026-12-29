import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STREAM_BLOCKED_MESSAGE,
  YTDLP_DOWNLOAD_URL,
  YTDLP_LINUX_ARM64_URL,
  YTDLP_LINUX_X64_URL,
  YTDLP_USER_AGENT,
  YTDLP_YOUTUBE_EXTRACTOR_ARG,
  buildYtDlpCommonArgs,
  buildYtDlpExtractorArgs,
  buildYtDlpFormatSelector,
  extractDirectVideoUrlFromHtml,
  getYtDlpDownloadCandidates,
  isYouTubeUrl,
  mapYtDlpError,
  pickBestPlayableStream,
  resolveInspectWarningMessage,
} from './media';

test('getYtDlpDownloadCandidates prioritizes python zipapp when python exists with standalone binary fallback', () => {
  const x64WithPy = getYtDlpDownloadCandidates('x64', true);
  assert.equal(x64WithPy.length, 2);
  assert.equal(x64WithPy[0].url, YTDLP_DOWNLOAD_URL);
  assert.equal(x64WithPy[0].mode, 'python');
  assert.equal(x64WithPy[1].url, YTDLP_LINUX_X64_URL);
  assert.equal(x64WithPy[1].mode, 'binary');
});

test('getYtDlpDownloadCandidates uses standalone linux ELF binary when python is absent', () => {
  const x64NoPy = getYtDlpDownloadCandidates('x64', false);
  assert.equal(x64NoPy.length, 1);
  assert.equal(x64NoPy[0].url, YTDLP_LINUX_X64_URL);
  assert.equal(x64NoPy[0].mode, 'binary');

  const armNoPy = getYtDlpDownloadCandidates('arm64', false);
  assert.equal(armNoPy.length, 1);
  assert.equal(armNoPy[0].url, YTDLP_LINUX_ARM64_URL);
  assert.equal(armNoPy[0].mode, 'binary');
});

test('buildYtDlpFormatSelector caps resolution for mp4 presets and selects bestaudio for mp3', () => {
  assert.equal(buildYtDlpFormatSelector('mp3', '720p'), 'bestaudio/best');
  const mp4720 = buildYtDlpFormatSelector('mp4', '720p');
  assert.match(mp4720, /height<=720/);
  assert.match(mp4720, /vcodec\^=avc1/);
  const mp4Orig = buildYtDlpFormatSelector('mp4', 'original');
  assert.doesNotMatch(mp4Orig, /height<=/);
  assert.match(mp4Orig, /vcodec\^=avc1/);
});

test('mapYtDlpError classifies Instagram, YouTube bot-check, age, geo, no-video, max-filesize, and 403/429 accurately', () => {
  assert.equal(mapYtDlpError("ERROR: [youtube] Sign in to confirm you\u2019re not a bot.").code, 'BOT_CHECK');
  assert.equal(mapYtDlpError('ERROR: [Instagram] Instagram sent an empty media response.').code, 'LOGIN_REQUIRED');
  assert.equal(mapYtDlpError('ERROR: [youtube] Sign in to confirm your age.').code, 'LOGIN_REQUIRED');
  assert.equal(mapYtDlpError('ERROR: [twitter] No video could be found in this tweet').code, 'NO_VIDEO');
  assert.equal(mapYtDlpError('[download] File is larger than max-filesize (200M > 150M). Aborting.').code, 'FILE_TOO_LARGE');
  assert.equal(mapYtDlpError('ERROR: HTTP Error 429: Too Many Requests').code, 'RATE_LIMIT');
  assert.equal(mapYtDlpError('ERROR: HTTP Error 403: Forbidden').code, 'FORBIDDEN');
  assert.equal(mapYtDlpError('ERROR: This video is not available in your country').code, 'GEO_BLOCKED');
  assert.equal(mapYtDlpError('ERROR: This live event will begin in 2 hours').code, 'LIVE_STREAM');
  assert.equal(mapYtDlpError('ERROR: Unable to download webpage: HTTP Error 410: Gone').code, 'HTTP_410');
  assert.equal(mapYtDlpError('ERROR: HTTP Error 401: Unauthorized').code, 'LOGIN_REQUIRED');
  assert.equal(mapYtDlpError('ERROR: HTTP Error 451: Unavailable For Legal Reasons').code, 'GEO_BLOCKED');
  assert.equal(mapYtDlpError('ERROR: HTTP Error 503: Service Unavailable').code, 'UPSTREAM_ERROR');
});

test('buildYtDlpExtractorArgs sets youtube player_client=android,web', () => {
  assert.deepEqual(buildYtDlpExtractorArgs(), [
    '--extractor-args',
    YTDLP_YOUTUBE_EXTRACTOR_ARG,
  ]);
  assert.equal(YTDLP_YOUTUBE_EXTRACTOR_ARG, 'youtube:player_client=android,web');
});

test('buildYtDlpCommonArgs includes desktop Chrome User-Agent and allows omitting it on fallback retry', () => {
  assert.deepEqual(buildYtDlpCommonArgs(true), [
    '--user-agent',
    YTDLP_USER_AGENT,
    '--extractor-args',
    YTDLP_YOUTUBE_EXTRACTOR_ARG,
  ]);
  assert.deepEqual(buildYtDlpCommonArgs(false), [
    '--extractor-args',
    YTDLP_YOUTUBE_EXTRACTOR_ARG,
  ]);
  assert.match(YTDLP_USER_AGENT, /Chrome\/120\.0\.0\.0/);
});

test('resolveInspectWarningMessage returns unified blocked copy without telling user to upload file', () => {
  const withPreview = resolveInspectWarningMessage({
    reasonCode: 'HTTP_410',
    warningMessage: 'raw 410',
    hasPreview: true,
  });
  assert.equal(withPreview, STREAM_BLOCKED_MESSAGE);
  assert.doesNotMatch(withPreview || '', /fayl sifatida yuklang/i);

  const ageBlocked = mapYtDlpError('ERROR: [youtube] Sign in to confirm your age.');
  assert.equal(ageBlocked.code, 'LOGIN_REQUIRED');
  assert.match(ageBlocked.message, /yosh cheklovi/i);
  assert.doesNotMatch(ageBlocked.message, /fayl sifatida yuklang/i);
});

test('pickBestPlayableStream prefers muxed MP4 and falls back to HLS m3u8', () => {
  const mp4Pick = pickBestPlayableStream({
    formats: [
      { url: 'https://cdn.example.com/master.m3u8', ext: 'm3u8', protocol: 'm3u8_native', vcodec: 'h264', acodec: 'aac', height: 1080 },
      { url: 'https://cdn.example.com/video-only.mp4', ext: 'mp4', protocol: 'https', vcodec: 'h264', acodec: 'none', height: 1080 },
      { url: 'https://cdn.example.com/muxed-720.mp4', ext: 'mp4', protocol: 'https', vcodec: 'avc1', acodec: 'mp4a', height: 720 },
    ],
  });
  assert.equal(mp4Pick?.streamType, 'mp4');
  assert.equal(mp4Pick?.streamUrl, 'https://cdn.example.com/muxed-720.mp4');

  const hlsPick = pickBestPlayableStream({
    formats: [
      { url: 'https://cdn.example.com/stream.m3u8', ext: 'm3u8', protocol: 'm3u8_native', vcodec: 'h264', acodec: 'aac', height: 720 },
    ],
  });
  assert.equal(hlsPick?.streamType, 'hls');
  assert.equal(hlsPick?.streamUrl, 'https://cdn.example.com/stream.m3u8');
});

test('extractDirectVideoUrlFromHtml returns only direct mp4/webm/m4v/mov URLs and isYouTubeUrl detects YouTube', () => {
  const base = new URL('https://example.com/watch/123');
  const htmlWithMp4 = '<meta property="og:video:secure_url" content="/cdn/clip.mp4?token=abc" />';
  assert.equal(
    extractDirectVideoUrlFromHtml(htmlWithMp4, base),
    'https://example.com/cdn/clip.mp4?token=abc'
  );

  const htmlWithEmbed = '<meta property="og:video" content="https://example.com/embed/123" />';
  assert.equal(extractDirectVideoUrlFromHtml(htmlWithEmbed, base), undefined);

  assert.equal(isYouTubeUrl('https://youtu.be/dQw4w9WgXcQ'), true);
  assert.equal(isYouTubeUrl('https://www.tiktok.com/@a/video/1'), false);
});
