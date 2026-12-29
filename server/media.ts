import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { assertSafeRemoteUrl, resolveSafePath, sanitizeDownloadName } from './security.ts';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const JOB_TEMP_DIR = path.join(os.tmpdir(), 'ovozformat-jobs');
export const YTDLP_RUNTIME_DIR = path.join(os.tmpdir(), 'ovozformat-bin');
export const YTDLP_DOWNLOAD_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';
export const YTDLP_LINUX_X64_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
export const YTDLP_LINUX_ARM64_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64';
const MIN_YTDLP_BYTES = 500 * 1024;
const MAX_YTDLP_BYTES = 85 * 1024 * 1024;
const BOOTSTRAP_RETRY_COOLDOWN_MS = 10_000;
export const MAX_FILE_BYTES = 150 * 1024 * 1024; // 150 MB
export const JOB_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const MAX_REDIRECT_HOPS = 5;

export const ALLOWED_MP3_BITRATES = [128, 192, 256, 320] as const;
export const ALLOWED_MP4_PRESETS = ['original', '1080p', '720p', '480p', '360p'] as const;

export type OutputFormat = 'mp3' | 'mp4';
export type Mp3Bitrate = (typeof ALLOWED_MP3_BITRATES)[number];
export type Mp4Preset = (typeof ALLOWED_MP4_PRESETS)[number];
export type JobStatus = 'queued' | 'downloading' | 'probing' | 'converting' | 'completed' | 'failed' | 'cancelled';

export interface MediaProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string;
  hasVideo: boolean;
  hasAudio: boolean;
  fileSizeBytes: number;
}

export interface ConversionJob {
  id: string;
  status: JobStatus;
  stageLabel: string;
  progress: number;
  sourceType: 'upload' | 'url' | 'sample';
  sourceTitle: string;
  sourcePlatform: string;
  sourceUrl?: string;
  format: OutputFormat;
  mp3Bitrate: Mp3Bitrate;
  mp4Preset: Mp4Preset;
  trimStartSec?: number;
  trimEndSec?: number;
  inputPath?: string;
  outputPath?: string;
  downloadName: string;
  inputInfo?: MediaProbeInfo;
  outputInfo?: MediaProbeInfo;
  error?: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

const jobs = new Map<string, ConversionJob>();
const activeProcesses = new Map<string, ChildProcess>();

export interface YtDlpRunner {
  command: string;
  prefixArgs: string[];
  path: string;
}

export interface YtDlpDownloadCandidate {
  url: string;
  fileName: string;
  mode: 'python' | 'binary';
}

export function getYtDlpDownloadCandidates(arch: string, hasPython: boolean): YtDlpDownloadCandidate[] {
  const linuxBinaryUrl = arch === 'arm64' ? YTDLP_LINUX_ARM64_URL : YTDLP_LINUX_X64_URL;
  const binaryCandidate: YtDlpDownloadCandidate = {
    url: linuxBinaryUrl,
    fileName: 'yt-dlp_linux',
    mode: 'binary',
  };
  const pythonCandidate: YtDlpDownloadCandidate = {
    url: YTDLP_DOWNLOAD_URL,
    fileName: 'yt-dlp',
    mode: 'python',
  };
  return hasPython ? [pythonCandidate, binaryCandidate] : [binaryCandidate];
}

let cachedYtDlpRunner: YtDlpRunner | null = null;
let cachedPythonCmd: string | null | undefined = undefined;
let pendingYtDlpBootstrap: Promise<YtDlpRunner | null> | null = null;
let lastBootstrapFailedAt = 0;
let lastBootstrapStatus = 'idle';
let cachedFfmpegInfo: { ffmpeg: boolean; ffprobe: boolean; ffmpegVersion: string } | null = null;

export function getYtDlpStatus(): string {
  if (cachedYtDlpRunner) return 'ready';
  return lastBootstrapStatus;
}

function findPythonCommand(): string | null {
  if (cachedPythonCmd !== undefined) return cachedPythonCmd;
  for (const candidate of ['python3', 'python']) {
    try {
      const check = spawnSync(candidate, ['--version'], {
        encoding: 'utf8',
        shell: false,
        timeout: 4000,
      });
      if (check.status === 0 && /python\s+3\./i.test(`${check.stdout || ''} ${check.stderr || ''}`)) {
        cachedPythonCmd = candidate;
        return candidate;
      }
    } catch {
      // Try next
    }
  }
  cachedPythonCmd = null;
  return null;
}

function testRunner(command: string, prefixArgs: string[], displayPath: string): YtDlpRunner | null {
  try {
    const check = spawnSync(command, [...prefixArgs, '--version'], {
      encoding: 'utf8',
      shell: false,
      timeout: 12_000,
    });
    if (check.status === 0 && (check.stdout || '').trim().length > 0) {
      return { command, prefixArgs, path: displayPath };
    }
  } catch {
    // Try next candidate
  }
  return null;
}

export function resolveYtDlpRunner(): YtDlpRunner | null {
  if (cachedYtDlpRunner) {
    if (!cachedYtDlpRunner.path.includes(path.sep) || fs.existsSync(cachedYtDlpRunner.path)) {
      return cachedYtDlpRunner;
    }
    cachedYtDlpRunner = null;
  }

  const pyCmd = findPythonCommand();
  const fileCandidates = Array.from(
    new Set([
      path.resolve(MODULE_DIR, '..', 'bin', 'yt-dlp_linux'),
      path.resolve(MODULE_DIR, '..', 'bin', 'yt-dlp'),
      path.resolve(process.cwd(), 'bin', 'yt-dlp_linux'),
      path.resolve(process.cwd(), 'bin', 'yt-dlp'),
      path.join(YTDLP_RUNTIME_DIR, 'yt-dlp_linux'),
      path.join(YTDLP_RUNTIME_DIR, 'yt-dlp'),
      '/usr/local/bin/yt-dlp',
      '/usr/bin/yt-dlp',
    ])
  );

  for (const filePath of fileCandidates) {
    if (!fs.existsSync(filePath)) continue;
    const isLinuxBinary = path.basename(filePath).includes('_linux');

    if (isLinuxBinary) {
      const directRunner = testRunner(filePath, [], filePath);
      if (directRunner) {
        cachedYtDlpRunner = directRunner;
        lastBootstrapStatus = 'ready';
        return directRunner;
      }
    }

    if (pyCmd) {
      const pyRunner = testRunner(pyCmd, [filePath], filePath);
      if (pyRunner) {
        cachedYtDlpRunner = pyRunner;
        lastBootstrapStatus = 'ready';
        return pyRunner;
      }
    }

    if (!isLinuxBinary) {
      const directRunner = testRunner(filePath, [], filePath);
      if (directRunner) {
        cachedYtDlpRunner = directRunner;
        lastBootstrapStatus = 'ready';
        return directRunner;
      }
    }
  }

  const pathRunner = testRunner('yt-dlp', [], 'yt-dlp');
  if (pathRunner) {
    cachedYtDlpRunner = pathRunner;
    lastBootstrapStatus = 'ready';
    return pathRunner;
  }

  return null;
}

export function resolveYtDlpBinary(): string | null {
  return resolveYtDlpRunner()?.path ?? null;
}

async function downloadWithNodeFetch(url: string, tempPath: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50_000);
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'OvozFormat/1.0' },
    });
    if (!response.ok || !response.url.startsWith('https://') || !response.body) {
      return false;
    }

    const declaredLen = Number.parseInt(response.headers.get('content-length') || '0', 10);
    if (declaredLen > MAX_YTDLP_BYTES) {
      return false;
    }

    let total = 0;
    const nodeStream = Readable.fromWeb(response.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
    nodeStream.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_YTDLP_BYTES) {
        controller.abort();
        nodeStream.destroy(new Error('Binary too large'));
      }
    });
    await pipeline(nodeStream, fs.createWriteStream(tempPath, { mode: 0o755 }));
    return total >= MIN_YTDLP_BYTES && total <= MAX_YTDLP_BYTES;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function downloadWithCurl(url: string, tempPath: string): boolean {
  try {
    const res = spawnSync(
      'curl',
      ['-fSL', '--proto', '=https', '--max-time', '60', '-A', 'OvozFormat/1.0', '-o', tempPath, url],
      { shell: false, timeout: 65_000 }
    );
    if (res.status !== 0 || !fs.existsSync(tempPath)) {
      return false;
    }
    const size = fs.statSync(tempPath).size;
    return size >= MIN_YTDLP_BYTES && size <= MAX_YTDLP_BYTES;
  } catch {
    return false;
  }
}

export async function ensureYtDlpReady(): Promise<YtDlpRunner | null> {
  const existing = resolveYtDlpRunner();
  if (existing) return existing;

  if (pendingYtDlpBootstrap) {
    return pendingYtDlpBootstrap;
  }

  if (lastBootstrapFailedAt > 0 && Date.now() - lastBootstrapFailedAt < BOOTSTRAP_RETRY_COOLDOWN_MS) {
    return null;
  }

  pendingYtDlpBootstrap = (async (): Promise<YtDlpRunner | null> => {
    try {
      fs.mkdirSync(YTDLP_RUNTIME_DIR, { recursive: true, mode: 0o700 });
      const pyCmd = findPythonCommand();
      const candidates = getYtDlpDownloadCandidates(process.arch, Boolean(pyCmd));
      let anyDownloaded = false;

      for (const candidate of candidates) {
        const targetPath = path.join(YTDLP_RUNTIME_DIR, candidate.fileName);
        const tempPath = `${targetPath}.${crypto.randomUUID()}.tmp`;
        try {
          const downloaded =
            (await downloadWithNodeFetch(candidate.url, tempPath)) ||
            downloadWithCurl(candidate.url, tempPath);

          if (!downloaded) {
            fs.rmSync(tempPath, { force: true });
            continue;
          }
          anyDownloaded = true;
          try {
            fs.chmodSync(tempPath, 0o755);
          } catch {
            // ignore chmod failure on restricted fs
          }

          let verified: YtDlpRunner | null = null;
          if (candidate.mode === 'python' && pyCmd) {
            verified = testRunner(pyCmd, [tempPath], targetPath) || testRunner(tempPath, [], targetPath);
          } else {
            verified = testRunner(tempPath, [], targetPath);
          }

          if (!verified) {
            fs.rmSync(tempPath, { force: true });
            continue;
          }

          fs.renameSync(tempPath, targetPath);
          const finalRunner: YtDlpRunner =
            verified.command === tempPath
              ? { command: targetPath, prefixArgs: [], path: targetPath }
              : { command: verified.command, prefixArgs: [targetPath], path: targetPath };
          cachedYtDlpRunner = finalRunner;
          lastBootstrapStatus = 'ready';
          lastBootstrapFailedAt = 0;
          return finalRunner;
        } catch {
          fs.rmSync(tempPath, { force: true });
        }
      }

      lastBootstrapFailedAt = Date.now();
      lastBootstrapStatus = anyDownloaded ? 'verify_failed' : 'download_failed';
      return null;
    } catch {
      lastBootstrapFailedAt = Date.now();
      lastBootstrapStatus = 'bootstrap_error';
      return null;
    } finally {
      pendingYtDlpBootstrap = null;
    }
  })();

  return pendingYtDlpBootstrap;
}

function getOptionalCookiesPath(): string | null {
  const raw = (process.env.YTDLP_COOKIES_FILE || '').trim();
  if (!raw) return null;
  const resolved = path.resolve(raw);
  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    return resolved;
  }
  return null;
}

export function ensureTempDir(): void {
  fs.mkdirSync(JOB_TEMP_DIR, { recursive: true, mode: 0o700 });
}

export function clearStaleTempFiles(): void {
  ensureTempDir();
  const now = Date.now();
  try {
    const entries = fs.readdirSync(JOB_TEMP_DIR);
    for (const entry of entries) {
      const target = resolveSafePath(JOB_TEMP_DIR, entry);
      const stat = fs.statSync(target);
      if (now - stat.mtimeMs > JOB_TTL_MS) {
        fs.rmSync(target, { force: true });
      }
    }
  } catch {
    // Ignore cleanup errors on startup
  }
}

export function cleanupExpiredJobs(): void {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    const isActive = job.status === 'queued' || job.status === 'downloading' || job.status === 'probing' || job.status === 'converting';
    if (!isActive && now - job.updatedAt > JOB_TTL_MS) {
      deleteJobFiles(job);
      jobs.delete(id);
    }
  }
  clearStaleTempFiles();
}

export function deleteJobFiles(job: ConversionJob): void {
  for (const filePath of [job.inputPath, job.outputPath]) {
    if (!filePath) continue;
    try {
      const resolved = path.resolve(filePath);
      if (resolved.startsWith(path.resolve(JOB_TEMP_DIR) + path.sep) && fs.existsSync(resolved)) {
        fs.rmSync(resolved, { force: true });
      }
    } catch {
      // Best-effort cleanup
    }
  }
}

export function detectCapabilities() {
  if (!cachedFfmpegInfo) {
    const ffmpegRes = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', shell: false });
    const ffprobeRes = spawnSync('ffprobe', ['-version'], { encoding: 'utf8', shell: false });
    const firstLine = (ffmpegRes.stdout || '').split('\n')[0] || '';
    const versionMatch = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
    cachedFfmpegInfo = {
      ffmpeg: ffmpegRes.status === 0,
      ffprobe: ffprobeRes.status === 0,
      ffmpegVersion: versionMatch ? versionMatch[1] : '',
    };
  }

  const ytRunner = resolveYtDlpRunner();
  return {
    ffmpeg: cachedFfmpegInfo.ffmpeg,
    ffprobe: cachedFfmpegInfo.ffprobe,
    ytDlp: Boolean(ytRunner),
    ytDlpPath: ytRunner?.path || '',
    ffmpegVersion: cachedFfmpegInfo.ffmpegVersion,
  };
}

export function getJob(id: string): ConversionJob | undefined {
  return jobs.get(id);
}

export function serializeJob(job: ConversionJob) {
  return {
    id: job.id,
    status: job.status,
    stageLabel: job.stageLabel,
    progress: Math.round(job.progress),
    sourceType: job.sourceType,
    sourceTitle: job.sourceTitle,
    sourcePlatform: job.sourcePlatform,
    format: job.format,
    mp3Bitrate: job.mp3Bitrate,
    mp4Preset: job.mp4Preset,
    trimStartSec: job.trimStartSec,
    trimEndSec: job.trimEndSec,
    downloadName: job.downloadName,
    inputInfo: job.inputInfo,
    outputInfo: job.outputInfo,
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt,
    streamUrl: job.status === 'completed' ? `/api/jobs/${job.id}/stream` : undefined,
    downloadUrl: job.status === 'completed' ? `/api/jobs/${job.id}/download` : undefined,
  };
}

export function createJobRecord(params: {
  sourceType: 'upload' | 'url' | 'sample';
  sourceTitle: string;
  sourcePlatform: string;
  sourceUrl?: string;
  format: OutputFormat;
  mp3Bitrate: Mp3Bitrate;
  mp4Preset: Mp4Preset;
  trimStartSec?: number;
  trimEndSec?: number;
  inputPath?: string;
}): ConversionJob {
  const id = crypto.randomUUID();
  const now = Date.now();
  const job: ConversionJob = {
    id,
    status: 'queued',
    stageLabel: 'Navbatga qo‘shildi',
    progress: 0,
    sourceType: params.sourceType,
    sourceTitle: params.sourceTitle,
    sourcePlatform: params.sourcePlatform,
    sourceUrl: params.sourceUrl,
    format: params.format,
    mp3Bitrate: params.mp3Bitrate,
    mp4Preset: params.mp4Preset,
    trimStartSec: params.trimStartSec,
    trimEndSec: params.trimEndSec,
    inputPath: params.inputPath,
    downloadName: sanitizeDownloadName(params.sourceTitle, params.format),
    createdAt: now,
    updatedAt: now,
  };
  jobs.set(id, job);
  return job;
}

export function cancelAndRemoveJob(id: string): boolean {
  const job = jobs.get(id);
  if (!job) return false;

  const proc = activeProcesses.get(id);
  if (proc) {
    job.status = 'cancelled';
    job.stageLabel = 'Bekor qilindi';
    job.updatedAt = Date.now();
    try {
      proc.kill('SIGKILL');
    } catch {
      // Ignore already exited
    }
    activeProcesses.delete(id);
  }

  deleteJobFiles(job);
  jobs.delete(id);
  return true;
}

export function probeMediaFile(filePath: string): Promise<MediaProbeInfo> {
  return new Promise((resolve, reject) => {
    const stat = fs.statSync(filePath);
    const args = [
      '-v', 'error',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath,
    ];

    const proc = spawn('ffprobe', args, { shell: false });
    let stdout = '';
    let stderr = '';

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('Faylni tahlil qilish vaqti tugadi.'));
    }, 15_000);

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    proc.on('error', () => {
      clearTimeout(timer);
      reject(new Error('FFprobe dasturi ishga tushmadi.'));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr ? 'Bu fayl media sifatida o‘qilmadi. Boshqa video yoki audio fayl tanlang.' : 'Faylni o‘qishda xatolik yuz berdi.'));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as {
          format?: { duration?: string; size?: string };
          streams?: Array<{
            codec_type?: string;
            codec_name?: string;
            width?: number;
            height?: number;
            duration?: string;
          }>;
        };
        const streams = parsed.streams || [];
        const videoStream = streams.find((s) => s.codec_type === 'video');
        const audioStream = streams.find((s) => s.codec_type === 'audio');
        const rawDuration = Number.parseFloat(parsed.format?.duration || videoStream?.duration || audioStream?.duration || '0');

        resolve({
          durationSec: Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0,
          width: videoStream?.width || 0,
          height: videoStream?.height || 0,
          videoCodec: videoStream?.codec_name || '',
          audioCodec: audioStream?.codec_name || '',
          hasVideo: Boolean(videoStream),
          hasAudio: Boolean(audioStream),
          fileSizeBytes: stat.size,
        });
      } catch {
        reject(new Error('Media ma’lumotlarini tahlil qilib bo‘lmadi.'));
      }
    });
  });
}

export function buildFfmpegArgs(params: {
  inputPath: string;
  outputPath: string;
  format: OutputFormat;
  mp3Bitrate: Mp3Bitrate;
  mp4Preset: Mp4Preset;
  trimStartSec?: number;
  trimEndSec?: number;
  hasVideo: boolean;
}): string[] {
  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin'];

  if (typeof params.trimStartSec === 'number' && params.trimStartSec > 0) {
    args.push('-ss', params.trimStartSec.toFixed(2));
  }

  args.push('-i', params.inputPath);

  if (
    typeof params.trimEndSec === 'number' &&
    params.trimEndSec > 0 &&
    params.trimEndSec > (params.trimStartSec || 0)
  ) {
    const duration = params.trimEndSec - (params.trimStartSec || 0);
    args.push('-t', duration.toFixed(2));
  }

  if (params.format === 'mp3') {
    args.push(
      '-vn',
      '-c:a', 'libmp3lame',
      '-b:a', `${params.mp3Bitrate}k`,
      '-ar', '44100',
      '-ac', '2',
      '-map_metadata', '0',
      '-id3v2_version', '3',
    );
  } else {
    if (!params.hasVideo) {
      throw new Error('Bu faylda video oqimi yo‘q. Uni MP3 formatiga aylantiring.');
    }

    const scaleMap: Record<Mp4Preset, string | null> = {
      original: null,
      '1080p': 'scale=-2:min(1080\\,ih)',
      '720p': 'scale=-2:min(720\\,ih)',
      '480p': 'scale=-2:min(480\\,ih)',
      '360p': 'scale=-2:min(360\\,ih)',
    };
    const scaleFilter = scaleMap[params.mp4Preset];

    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', params.mp4Preset === 'original' ? '20' : '23', '-pix_fmt', 'yuv420p');
    if (scaleFilter) {
      args.push('-vf', scaleFilter);
    }
    args.push('-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart');
  }

  args.push('-progress', 'pipe:1', '-nostats', params.outputPath);
  return args;
}

export async function generateSampleVideo(outputPath: string): Promise<void> {
  ensureTempDir();
  const tempPath = `${outputPath}.${crypto.randomUUID()}.tmp.mp4`;
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel', 'error',
    '-f', 'lavfi',
    '-i', 'testsrc2=size=1280x720:rate=30:duration=8',
    '-f', 'lavfi',
    '-i', 'sine=frequency=440:sample_rate=44100:duration=8',
    '-f', 'lavfi',
    '-i', 'sine=frequency=554.37:sample_rate=44100:duration=8',
    '-filter_complex', '[1:a][2:a]amix=inputs=2:duration=shortest:normalize=0,volume=0.22,aformat=sample_rates=44100:channel_layouts=stereo[a]',
    '-map', '0:v',
    '-map', '[a]',
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-ac', '2',
    '-shortest',
    '-movflags', '+faststart',
    tempPath,
  ];

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { shell: false });
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      fs.rmSync(tempPath, { force: true });
      reject(new Error('Sinov videosini yaratish vaqti tugadi.'));
    }, 20_000);
    proc.on('error', () => {
      clearTimeout(timer);
      fs.rmSync(tempPath, { force: true });
      reject(new Error('FFmpeg ishga tushmadi.'));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && fs.existsSync(tempPath) && fs.statSync(tempPath).size > 0) {
        fs.renameSync(tempPath, outputPath);
        resolve();
      } else {
        fs.rmSync(tempPath, { force: true });
        reject(new Error('Sinov videosini yaratib bo‘lmadi.'));
      }
    });
  });
}

async function fetchWithSafeRedirects(
  rawUrl: string,
  signal: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<{ response: Response; finalUrl: URL }> {
  let currentUrl = await assertSafeRemoteUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const response = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: {
        'User-Agent': YTDLP_USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.9,uz;q=0.8',
        ...(extraHeaders || {}),
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Havola yo‘naltirish manzili noto‘g‘ri.');
      }
      const nextRaw = new URL(location, currentUrl).toString();
      currentUrl = await assertSafeRemoteUrl(nextRaw);
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Juda ko‘p yo‘naltirishlar aniqlandi.');
}

async function downloadDirectUrl(job: ConversionJob, overrideUrl?: string): Promise<string> {
  const targetUrl = overrideUrl || job.sourceUrl;
  if (!targetUrl) {
    throw new Error('Video havolasi topilmadi.');
  }

  ensureTempDir();
  job.status = 'downloading';
  job.stageLabel = 'Havoladan yuklanmoqda';
  job.progress = 5;
  job.updatedAt = Date.now();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 35_000);

  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(targetUrl, controller.signal);

    if (!response.ok) {
      throw new Error(`Manba server ${response.status} xatosini qaytardi. Havola ochiq ekanligini tekshiring.`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      throw new Error(
        'Bu havola to‘g‘ridan-to‘g‘ri video fayl emas, balki veb-sahifa. To‘g‘ridan-to‘g‘ri .mp4/.webm havolasini kiriting yoki videoni fayl sifatida yuklang.'
      );
    }

    const contentLengthHeader = response.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;
    if (totalBytes > MAX_FILE_BYTES) {
      throw new Error('Masofaviy video hajmi 150 MB chegarasidan katta.');
    }

    const urlExtMatch = finalUrl.pathname.match(/\.([a-z0-9]{2,5})$/i);
    const safeExt = urlExtMatch ? urlExtMatch[1].toLowerCase() : 'mp4';
    const inputPath = resolveSafePath(JOB_TEMP_DIR, `${job.id}-input.${safeExt.replace(/[^a-z0-9]/g, '') || 'mp4'}`);

    if (!response.body) {
      throw new Error('Havoladan ma’lumot oqimi olinmadi.');
    }

    let downloaded = 0;
    const nodeStream = Readable.fromWeb(response.body as unknown as Parameters<typeof Readable.fromWeb>[0]);

    nodeStream.on('data', (chunk: Buffer) => {
      downloaded += chunk.length;
      if (downloaded > MAX_FILE_BYTES) {
        controller.abort();
        nodeStream.destroy(new Error('Fayl hajmi 150 MB chegarasidan oshdi.'));
        return;
      }
      if (totalBytes > 0) {
        job.progress = 5 + Math.min(30, (downloaded / totalBytes) * 30);
      } else {
        job.progress = Math.min(30, 5 + downloaded / (1024 * 1024));
      }
      job.updatedAt = Date.now();
    });

    const writeStream = fs.createWriteStream(inputPath);
    await pipeline(nodeStream, writeStream);

    return inputPath;
  } finally {
    clearTimeout(timeout);
  }
}

export interface RemoteMediaMetadata {
  title?: string;
  uploader?: string;
  durationSec?: number;
  thumbnail?: string;
  extractor?: string;
  platformLabel?: string;
  canConvertDirectly: boolean;
  reasonCode?: string;
  warningMessage?: string;
  directMediaUrl?: string;
  streamUrl?: string;
  streamType?: 'mp4' | 'hls' | 'stream';
  streamHeaders?: Record<string, string>;
}

export interface StreamProxyRecord {
  token: string;
  url: string;
  title: string;
  downloadName: string;
  streamType: 'mp4' | 'hls' | 'stream';
  headers?: Record<string, string>;
  createdAt: number;
}

const STREAM_PROXY_TTL_MS = 15 * 60 * 1000;
const MAX_STREAM_PROXY_ENTRIES = 200;
const streamProxyStore = new Map<string, StreamProxyRecord>();

function pruneStreamProxyStore(): void {
  const now = Date.now();
  for (const [token, entry] of streamProxyStore.entries()) {
    if (now - entry.createdAt > STREAM_PROXY_TTL_MS) {
      streamProxyStore.delete(token);
    }
  }
  while (streamProxyStore.size > MAX_STREAM_PROXY_ENTRIES) {
    const oldestKey = streamProxyStore.keys().next().value;
    if (!oldestKey) break;
    streamProxyStore.delete(oldestKey);
  }
}

export function registerStreamProxyEntry(params: {
  url: string;
  title: string;
  streamType: 'mp4' | 'hls' | 'stream';
  headers?: Record<string, string>;
}): StreamProxyRecord {
  pruneStreamProxyStore();
  const token = crypto.randomUUID();
  const safeHeaders: Record<string, string> = {};
  if (params.headers) {
    for (const [k, v] of Object.entries(params.headers)) {
      const lower = k.toLowerCase();
      if ((lower === 'user-agent' || lower === 'referer' || lower === 'origin') && typeof v === 'string' && v.trim()) {
        safeHeaders[k] = v.trim().slice(0, 500);
      }
    }
  }
  const entry: StreamProxyRecord = {
    token,
    url: params.url,
    title: params.title,
    downloadName: sanitizeDownloadName(params.title || 'video', 'mp4'),
    streamType: params.streamType,
    headers: Object.keys(safeHeaders).length > 0 ? safeHeaders : undefined,
    createdAt: Date.now(),
  };
  streamProxyStore.set(token, entry);
  return entry;
}

export function getStreamProxyEntry(token: string): StreamProxyRecord | undefined {
  pruneStreamProxyStore();
  return streamProxyStore.get(token);
}

export interface YtDlpFormatCandidate {
  url?: string;
  ext?: string;
  protocol?: string;
  vcodec?: string;
  acodec?: string;
  height?: number;
  tbr?: number;
  http_headers?: Record<string, string>;
}

export function pickBestPlayableStream(info: {
  url?: string;
  ext?: string;
  protocol?: string;
  http_headers?: Record<string, string>;
  formats?: YtDlpFormatCandidate[];
}): { streamUrl: string; streamType: 'mp4' | 'hls' | 'stream'; streamHeaders?: Record<string, string> } | null {
  const isHttp = (u: string | undefined): u is string => {
    if (!u) return false;
    try {
      const p = new URL(u).protocol;
      return p === 'http:' || p === 'https:';
    } catch {
      return false;
    }
  };

  const isHlsCandidate = (f: { url?: string; protocol?: string; ext?: string }): boolean => {
    const proto = (f.protocol || '').toLowerCase();
    const ext = (f.ext || '').toLowerCase();
    return (
      proto.includes('m3u8') ||
      ext === 'm3u8' ||
      /\.m3u8(\?|$)/i.test(f.url || '')
    );
  };

  const hasVideoAndAudio = (f: YtDlpFormatCandidate): boolean => {
    const vc = (f.vcodec || '').toLowerCase();
    const ac = (f.acodec || '').toLowerCase();
    return Boolean(vc && vc !== 'none' && ac && ac !== 'none');
  };

  const formats = Array.isArray(info.formats) ? info.formats : [];

  // 1. Prefer muxed progressive MP4 (playable directly in Chrome <video> with sound)
  const muxedMp4 = formats
    .filter(
      (f) =>
        isHttp(f.url) &&
        hasVideoAndAudio(f) &&
        !isHlsCandidate(f) &&
        (f.ext || '').toLowerCase() === 'mp4'
    )
    .sort((a, b) => {
      const aCap = (a.height || 0) <= 1080 ? 1 : 0;
      const bCap = (b.height || 0) <= 1080 ? 1 : 0;
      if (aCap !== bCap) return bCap - aCap;
      const hDiff = (b.height || 0) - (a.height || 0);
      if (hDiff !== 0) return hDiff;
      return (b.tbr || 0) - (a.tbr || 0);
    });

  if (muxedMp4[0]?.url) {
    return {
      streamUrl: muxedMp4[0].url,
      streamType: 'mp4',
      streamHeaders: muxedMp4[0].http_headers || info.http_headers,
    };
  }

  // 2. Fallback to any muxed progressive HTTP stream (e.g. WebM)
  const muxedAny = formats
    .filter((f) => isHttp(f.url) && hasVideoAndAudio(f) && !isHlsCandidate(f))
    .sort((a, b) => (b.height || 0) - (a.height || 0));

  if (muxedAny[0]?.url) {
    return {
      streamUrl: muxedAny[0].url,
      streamType: 'stream',
      streamHeaders: muxedAny[0].http_headers || info.http_headers,
    };
  }

  // 3. Fallback to HLS (.m3u8) manifest for hls.js playback
  const hlsFormats = formats
    .filter((f) => isHttp(f.url) && isHlsCandidate(f) && (f.vcodec || '').toLowerCase() !== 'none')
    .sort((a, b) => {
      const aBoth = hasVideoAndAudio(a) ? 1 : 0;
      const bBoth = hasVideoAndAudio(b) ? 1 : 0;
      if (aBoth !== bBoth) return bBoth - aBoth;
      return (b.height || 0) - (a.height || 0);
    });

  if (hlsFormats[0]?.url) {
    return {
      streamUrl: hlsFormats[0].url,
      streamType: 'hls',
      streamHeaders: hlsFormats[0].http_headers || info.http_headers,
    };
  }

  // 4. Direct top-level info.url fallback
  if (isHttp(info.url)) {
    const type: 'mp4' | 'hls' | 'stream' = isHlsCandidate(info)
      ? 'hls'
      : (info.ext || '').toLowerCase() === 'mp4' || /\.mp4(\?|$)/i.test(info.url)
        ? 'mp4'
        : 'stream';
    return {
      streamUrl: info.url,
      streamType: type,
      streamHeaders: info.http_headers,
    };
  }

  return null;
}

export async function fetchRemoteStreamWithSafeRedirects(
  rawUrl: string,
  options: {
    rangeHeader?: string;
    extraHeaders?: Record<string, string>;
    signal: AbortSignal;
  }
): Promise<{ response: Response; finalUrl: URL }> {
  let currentUrl = await assertSafeRemoteUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const headers: Record<string, string> = {
      'User-Agent': YTDLP_USER_AGENT,
      ...(options.extraHeaders || {}),
    };
    if (options.rangeHeader) {
      headers['Range'] = options.rangeHeader;
    }

    const response = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: options.signal,
      headers,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Yo‘naltirish manzili noto‘g‘ri.');
      }
      currentUrl = await assertSafeRemoteUrl(new URL(location, currentUrl).toString());
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Juda ko‘p yo‘naltirishlar aniqlandi.');
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number.parseInt(dec, 10)));
}

function isSafeHttpImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // ignore invalid URL
  }
  return undefined;
}

export function buildYtDlpFormatSelector(format: OutputFormat, mp4Preset: Mp4Preset): string {
  if (format === 'mp3') {
    return 'bestaudio/best';
  }
  const heightMap: Record<Mp4Preset, number | null> = {
    original: null,
    '1080p': 1080,
    '720p': 720,
    '480p': 480,
    '360p': 360,
  };
  const maxHeight = heightMap[mp4Preset];
  if (!maxHeight) {
    return 'bv*[vcodec^=avc1]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/b[ext=mp4]/b';
  }
  return `bv*[height<=${maxHeight}][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=${maxHeight}][ext=mp4]+ba[ext=m4a]/bv*[height<=${maxHeight}]+ba/b[height<=${maxHeight}]/bv*+ba/b`;
}

export const YTDLP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

export const YTDLP_YOUTUBE_EXTRACTOR_ARG = 'youtube:player_client=android,web';

export function buildYtDlpExtractorArgs(): string[] {
  return ['--extractor-args', YTDLP_YOUTUBE_EXTRACTOR_ARG];
}

export function buildYtDlpCommonArgs(useCustomUserAgent = true): string[] {
  return useCustomUserAgent
    ? ['--user-agent', YTDLP_USER_AGENT, ...buildYtDlpExtractorArgs()]
    : buildYtDlpExtractorArgs();
}

export function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    return host === 'youtu.be' || host.endsWith('youtube.com');
  } catch {
    return false;
  }
}

export const STREAM_BLOCKED_MESSAGE =
  'Bu sayt videoni to‘g‘ridan-to‘g‘ri yuklashga ruxsat bermadi. Uni pastdagi pleyerda yoki asl saytida ochib ko‘rishingiz mumkin.';

export function resolveInspectWarningMessage(params: {
  reasonCode?: string;
  warningMessage?: string;
  hasPreview: boolean;
}): string | undefined {
  if (!params.warningMessage) return undefined;
  if (params.reasonCode === 'LOGIN_REQUIRED') {
    return 'Bu video yopiq yoki yosh chekloviga ega. Uni asl saytida ochib ko‘rishingiz mumkin.';
  }
  if (params.reasonCode === 'GEO_BLOCKED') {
    return 'Bu video hozirgi hududda ko‘rsatilmaydi. Uni asl saytida tekshirib ko‘rishingiz mumkin.';
  }
  if (params.reasonCode === 'UNAVAILABLE' && !params.hasPreview) {
    return 'Bu video topilmadi yoki o‘chirilgan bo‘lishi mumkin.';
  }
  const blockedCodes = new Set([
    'HTTP_410',
    'FORBIDDEN',
    'BOT_CHECK',
    'UNAVAILABLE',
    'UNSUPPORTED_URL',
    'YTDLP_ERROR',
  ]);
  if (blockedCodes.has(params.reasonCode || '')) {
    return STREAM_BLOCKED_MESSAGE;
  }
  return params.warningMessage;
}

export function extractDirectVideoUrlFromHtml(html: string, baseUrl: URL): string | undefined {
  const getMeta = (attr: string, key: string): string | undefined => {
    const pattern = new RegExp(`<meta[^>]+${attr}=["']${key}["'][^>]+content=["']([^"']+)["']`, 'i');
    const altPattern = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attr}=["']${key}["']`, 'i');
    const match = html.match(pattern) || html.match(altPattern);
    return match?.[1] ? decodeHtmlEntities(match[1].trim()) : undefined;
  };

  const candidates = [
    getMeta('property', 'og:video:secure_url'),
    getMeta('property', 'og:video:url'),
    getMeta('property', 'og:video'),
    getMeta('name', 'twitter:player:stream'),
  ];

  const jsonLdMatch = html.match(/"contentUrl"\s*:\s*"([^"]+)"/i);
  if (jsonLdMatch?.[1]) {
    candidates.push(decodeHtmlEntities(jsonLdMatch[1].replace(/\\\//g, '/').trim()));
  }

  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      if (/\.(mp4|webm|m4v|mov)$/i.test(resolved.pathname)) {
        return resolved.toString();
      }
    } catch {
      // skip invalid URL
    }
  }
  return undefined;
}

function getJsRuntimeArg(): string {
  const nodeExec = process.execPath;
  if (nodeExec && fs.existsSync(nodeExec) && path.basename(nodeExec).toLowerCase().includes('node')) {
    return `node:${nodeExec}`;
  }
  return 'node';
}

export function mapYtDlpError(output: string): { code: string; message: string } {
  const normalized = output.replace(/[’‘]/g, "'").toLowerCase();

  if (normalized.includes('file is larger than max-filesize')) {
    return {
      code: 'FILE_TOO_LARGE',
      message: 'Video hajmi juda katta (150 MB dan ortiq). Kichikroq sifat yoki qisqaroq video tanlang.',
    };
  }
  if (
    normalized.includes('sign in to confirm your age') ||
    normalized.includes('age-restricted') ||
    normalized.includes('confirm your age')
  ) {
    return {
      code: 'LOGIN_REQUIRED',
      message: 'Bu video yosh chekloviga ega. Uni asl saytida ochib ko‘rishingiz mumkin.',
    };
  }
  if (
    normalized.includes('sign in to confirm') ||
    normalized.includes('not a bot') ||
    normalized.includes('verify you are human') ||
    normalized.includes('captcha')
  ) {
    return {
      code: 'BOT_CHECK',
      message: STREAM_BLOCKED_MESSAGE,
    };
  }
  if (
    normalized.includes('instagram sent an empty media response') ||
    normalized.includes('instagram api is not granting access') ||
    normalized.includes('only works when logged-in') ||
    normalized.includes('login required') ||
    normalized.includes('use --cookies') ||
    normalized.includes('private video') ||
    normalized.includes('members-only') ||
    normalized.includes('join this channel to get access') ||
    normalized.includes('subscriber-only')
  ) {
    return {
      code: 'LOGIN_REQUIRED',
      message: 'Bu video yopiq yoki kirishni talab qiladi. Uni asl saytida ochib ko‘rishingiz mumkin.',
    };
  }
  if (
    normalized.includes('http error 429') ||
    normalized.includes('too many requests') ||
    normalized.includes('rate-limit') ||
    normalized.includes('rate limit')
  ) {
    return {
      code: 'RATE_LIMIT',
      message: 'Hozir juda ko‘p so‘rov yuborildi. Bir necha daqiqadan keyin qayta urinib ko‘ring.',
    };
  }
  if (
    normalized.includes('not available in your country') ||
    normalized.includes('geo-restricted') ||
    normalized.includes('geoblocked') ||
    normalized.includes('blocked it in your country')
  ) {
    return {
      code: 'GEO_BLOCKED',
      message: 'Bu video hozirgi hududda ko‘rsatilmaydi. Uni asl saytida tekshirib ko‘rishingiz mumkin.',
    };
  }
  if (
    normalized.includes('no video could be found') ||
    normalized.includes('there is no video') ||
    normalized.includes('no media found')
  ) {
    return {
      code: 'NO_VIDEO',
      message: 'Bu post yoki havolada video topilmadi (rasm yoki matnli post bo‘lishi mumkin).',
    };
  }
  if (
    normalized.includes('this live event will begin') ||
    normalized.includes('is live') ||
    normalized.includes('live stream recording is not available')
  ) {
    return {
      code: 'LIVE_STREAM',
      message: 'Jonli efir (live stream) havolalarini hozircha aylantirib bo‘lmaydi. Efir yakunlangach qayta urinib ko‘ring.',
    };
  }
  if (
    normalized.includes('http error 403') ||
    normalized.includes('403 forbidden') ||
    normalized.includes('access denied') ||
    normalized.includes('ip address is blocked')
  ) {
    return {
      code: 'FORBIDDEN',
      message: STREAM_BLOCKED_MESSAGE,
    };
  }
  if (
    normalized.includes('requested format is not available') ||
    normalized.includes('no formats found')
  ) {
    return {
      code: 'FORMAT_UNAVAILABLE',
      message: 'Tanlangan sifat formati ushbu havola uchun topilmadi. Boshqa format (MP3/MP4) yoki sifat tanlab urinib ko‘ring.',
    };
  }
  if (
    normalized.includes('http error 410') ||
    normalized.includes('410: gone')
  ) {
    return {
      code: 'HTTP_410',
      message: STREAM_BLOCKED_MESSAGE,
    };
  }
  if (
    normalized.includes('http error 451') ||
    normalized.includes('unavailable for legal reasons')
  ) {
    return {
      code: 'GEO_BLOCKED',
      message: STREAM_BLOCKED_MESSAGE,
    };
  }
  if (
    normalized.includes('http error 401') ||
    normalized.includes('unauthorized')
  ) {
    return {
      code: 'LOGIN_REQUIRED',
      message: STREAM_BLOCKED_MESSAGE,
    };
  }
  if (
    normalized.includes('video unavailable') ||
    normalized.includes('has been removed') ||
    normalized.includes('no longer available') ||
    normalized.includes('tweet is unavailable') ||
    normalized.includes('post is unavailable') ||
    normalized.includes('not available') ||
    normalized.includes('http error 404')
  ) {
    return {
      code: 'UNAVAILABLE',
      message: STREAM_BLOCKED_MESSAGE,
    };
  }
  if (
    normalized.includes('http error 500') ||
    normalized.includes('http error 502') ||
    normalized.includes('http error 503') ||
    normalized.includes('http error 504') ||
    normalized.includes('bad gateway') ||
    normalized.includes('service unavailable')
  ) {
    return {
      code: 'UPSTREAM_ERROR',
      message: 'Bu sayt vaqtincha ishlamayapti. Birozdan keyin qayta urinib ko‘ring.',
    };
  }
  if (normalized.includes('unsupported url')) {
    return {
      code: 'UNSUPPORTED_URL',
      message: STREAM_BLOCKED_MESSAGE,
    };
  }
  if (normalized.includes('timed out') || normalized.includes('read timeout')) {
    return {
      code: 'TIMEOUT',
      message: 'Sayt javob bermadi. Internetingizni tekshirib, birozdan keyin qayta urinib ko‘ring.',
    };
  }
  return {
    code: 'YTDLP_ERROR',
    message: STREAM_BLOCKED_MESSAGE,
  };
}

function getOembedEndpoint(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const encoded = encodeURIComponent(rawUrl);
    if (host === 'youtu.be' || host.endsWith('youtube.com')) {
      return `https://www.youtube.com/oembed?url=${encoded}&format=json`;
    }
    if (host.endsWith('vimeo.com')) {
      return `https://vimeo.com/api/oembed.json?url=${encoded}`;
    }
    if (host.endsWith('tiktok.com')) {
      return `https://www.tiktok.com/oembed?url=${encoded}`;
    }
    if (host.endsWith('soundcloud.com')) {
      return `https://soundcloud.com/oembed?url=${encoded}&format=json`;
    }
    if (host.endsWith('dailymotion.com') || host === 'dai.ly') {
      return `https://www.dailymotion.com/services/oembed?url=${encoded}&format=json`;
    }
    if (host === 'x.com' || host.endsWith('twitter.com')) {
      return `https://publish.twitter.com/oembed?url=${encoded}`;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchOembedMetadata(rawUrl: string): Promise<Partial<RemoteMediaMetadata>> {
  const endpoint = getOembedEndpoint(rawUrl);
  if (!endpoint) return {};

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const { response } = await fetchWithSafeRedirects(endpoint, controller.signal);
    if (!response.ok) return {};
    const data = (await response.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
      provider_name?: string;
      duration?: number;
    };
    return {
      title: typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 140) : undefined,
      uploader: typeof data.author_name === 'string' && data.author_name.trim() ? data.author_name.trim().slice(0, 80) : undefined,
      thumbnail: isSafeHttpImageUrl(data.thumbnail_url),
      platformLabel: typeof data.provider_name === 'string' && data.provider_name.trim() ? data.provider_name.trim() : undefined,
      durationSec: typeof data.duration === 'number' && data.duration > 0 ? data.duration : undefined,
    };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenGraphMetadata(rawUrl: string): Promise<Partial<RemoteMediaMetadata>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(rawUrl, controller.signal);
    if (!response.ok) return {};
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html')) return {};
    if (!response.body) return {};

    // Read at most 512 KB of HTML head/meta tags safely
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let html = '';
    let bytesRead = 0;
    while (bytesRead < 512 * 1024) {
      const { value, done } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (html.includes('</head>')) break;
    }
    try {
      await reader.cancel();
    } catch {
      // ignore
    }

    const getMeta = (attr: string, key: string): string | undefined => {
      const pattern = new RegExp(`<meta[^>]+${attr}=["']${key}["'][^>]+content=["']([^"']+)["']`, 'i');
      const altPattern = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attr}=["']${key}["']`, 'i');
      const match = html.match(pattern) || html.match(altPattern);
      return match?.[1] ? decodeHtmlEntities(match[1].trim()) : undefined;
    };

    const rawTitle =
      getMeta('property', 'og:title') ||
      getMeta('name', 'twitter:title') ||
      html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim();

    const rawThumb =
      getMeta('property', 'og:image') ||
      getMeta('property', 'og:image:secure_url') ||
      getMeta('name', 'twitter:image');

    let resolvedThumb: string | undefined;
    if (rawThumb) {
      try {
        resolvedThumb = isSafeHttpImageUrl(new URL(rawThumb, finalUrl).toString());
      } catch {
        resolvedThumb = undefined;
      }
    }

    const rawDuration =
      getMeta('property', 'video:duration') ||
      getMeta('property', 'og:video:duration');
    const parsedDuration = rawDuration ? Number.parseFloat(rawDuration) : NaN;

    return {
      title: rawTitle ? decodeHtmlEntities(rawTitle).slice(0, 140) : undefined,
      thumbnail: resolvedThumb,
      platformLabel: getMeta('property', 'og:site_name'),
      durationSec: Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : undefined,
      directMediaUrl: extractDirectVideoUrlFromHtml(html, finalUrl),
    };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

async function inspectUrlWithYtDlp(rawUrl: string): Promise<RemoteMediaMetadata> {
  const ytRunner = await ensureYtDlpReady();
  if (!ytRunner) {
    return {
      canConvertDirectly: false,
      reasonCode: 'PLATFORM_EXTRACTOR_UNAVAILABLE',
      warningMessage: 'Havola yuklovchi komponent (yt-dlp) hozircha yuklab olinmadi. To‘g‘ridan-to‘g‘ri .mp4/.webm havolasini kiriting yoki faylni yuklang.',
    };
  }

  const runInspectOnce = (useCustomUserAgent: boolean, timeoutMs: number): Promise<RemoteMediaMetadata> => {
    const args = [
      ...ytRunner.prefixArgs,
      '--dump-single-json',
      '--no-playlist',
      '--no-warnings',
      '--skip-download',
      '--socket-timeout', '12',
      '--extractor-retries', '2',
      ...buildYtDlpCommonArgs(useCustomUserAgent),
      '--js-runtimes', getJsRuntimeArg(),
    ];

    const cookiesPath = getOptionalCookiesPath();
    if (cookiesPath) {
      args.push('--cookies', cookiesPath);
    }

    args.push('--', rawUrl);

    return new Promise<RemoteMediaMetadata>((resolve) => {
      const proc = spawn(ytRunner.command, args, { shell: false });
      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (result: RemoteMediaMetadata) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };

      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        finish({
          canConvertDirectly: true,
          reasonCode: 'INSPECT_TIMEOUT',
          warningMessage: 'Batafsil ma’lumot olish cho‘zildi, baribir aylantirishga urinib ko‘rishingiz mumkin.',
        });
      }, timeoutMs);

      proc.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < 4 * 1024 * 1024) {
          stdout += chunk.toString();
        }
      });
      proc.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 64 * 1024) {
          stderr += chunk.toString();
        }
      });
      proc.on('error', () => {
        finish({
          canConvertDirectly: false,
          reasonCode: 'YTDLP_ERROR',
          warningMessage: 'Platforma yuklovchisi ishga tushmadi.',
        });
      });
      proc.on('close', (code) => {
        if (code === 0 && stdout.trim()) {
          try {
            const info = JSON.parse(stdout) as {
              title?: string;
              uploader?: string;
              channel?: string;
              duration?: number;
              thumbnail?: string;
              thumbnails?: Array<{ url?: string; width?: number; height?: number }>;
              extractor_key?: string;
              url?: string;
              ext?: string;
              protocol?: string;
              http_headers?: Record<string, string>;
              formats?: YtDlpFormatCandidate[];
            };

            let bestThumb = isSafeHttpImageUrl(info.thumbnail);
            if (!bestThumb && Array.isArray(info.thumbnails) && info.thumbnails.length > 0) {
              const sorted = [...info.thumbnails]
                .filter((t) => isSafeHttpImageUrl(t.url))
                .sort((a, b) => (b.width || 0) - (a.width || 0));
              bestThumb = sorted[0]?.url;
            }

            const playable = pickBestPlayableStream(info);

            finish({
              title: typeof info.title === 'string' && info.title.trim() ? info.title.trim().slice(0, 140) : undefined,
              uploader: (info.uploader || info.channel || '').trim().slice(0, 80) || undefined,
              durationSec: typeof info.duration === 'number' && info.duration > 0 ? info.duration : undefined,
              thumbnail: bestThumb,
              extractor: info.extractor_key,
              platformLabel: info.extractor_key && info.extractor_key !== 'Generic' ? info.extractor_key : undefined,
              canConvertDirectly: true,
              streamUrl: playable?.streamUrl,
              streamType: playable?.streamType,
              streamHeaders: playable?.streamHeaders,
            });
            return;
          } catch {
            // Fall through to error mapping
          }
        }

        const mapped = mapYtDlpError(`${stderr}\n${stdout.slice(0, 4096)}`);
        const blockedCodes = new Set([
          'BOT_CHECK',
          'LOGIN_REQUIRED',
          'HTTP_410',
          'UNAVAILABLE',
          'UNSUPPORTED_URL',
          'NO_VIDEO',
          'LIVE_STREAM',
          'GEO_BLOCKED',
          'FILE_TOO_LARGE',
        ]);
        finish({
          canConvertDirectly: !blockedCodes.has(mapped.code),
          reasonCode: mapped.code,
          warningMessage: mapped.message,
        });
      });
    });
  };

  const firstAttempt = await runInspectOnce(true, 18_000);
  if (
    !firstAttempt.canConvertDirectly &&
    !isYouTubeUrl(rawUrl) &&
    (firstAttempt.reasonCode === 'HTTP_410' || firstAttempt.reasonCode === 'FORBIDDEN')
  ) {
    const retryAttempt = await runInspectOnce(false, 10_000);
    if (retryAttempt.canConvertDirectly || retryAttempt.thumbnail || retryAttempt.title) {
      return retryAttempt;
    }
  }
  return firstAttempt;
}

export async function inspectRemoteMediaMetadata(rawUrl: string): Promise<RemoteMediaMetadata> {
  await assertSafeRemoteUrl(rawUrl);

  const [oembed, ytDlpMeta] = await Promise.all([
    fetchOembedMetadata(rawUrl),
    inspectUrlWithYtDlp(rawUrl),
  ]);

  let og: Partial<RemoteMediaMetadata> = {};
  if ((!ytDlpMeta.thumbnail && !oembed.thumbnail) || !ytDlpMeta.canConvertDirectly) {
    og = await fetchOpenGraphMetadata(rawUrl);
  }

  let safeDirectMediaUrl: string | undefined;
  if (!ytDlpMeta.canConvertDirectly && og.directMediaUrl) {
    try {
      await assertSafeRemoteUrl(og.directMediaUrl);
      safeDirectMediaUrl = og.directMediaUrl;
    } catch {
      safeDirectMediaUrl = undefined;
    }
  }

  const finalTitle = ytDlpMeta.title || oembed.title || og.title;
  const finalUploader = ytDlpMeta.uploader || oembed.uploader;
  const finalThumbnail = ytDlpMeta.thumbnail || oembed.thumbnail || og.thumbnail;
  const hasPreview = Boolean(finalTitle || finalThumbnail || finalUploader);

  let safeStreamUrl: string | undefined;
  let safeStreamType: 'mp4' | 'hls' | 'stream' | undefined;
  let safeStreamHeaders: Record<string, string> | undefined;

  const candidateStream = ytDlpMeta.streamUrl || safeDirectMediaUrl;
  if (candidateStream) {
    try {
      await assertSafeRemoteUrl(candidateStream);
      safeStreamUrl = candidateStream;
      safeStreamType =
        ytDlpMeta.streamUrl
          ? ytDlpMeta.streamType
          : /\.m3u8(\?|$)/i.test(candidateStream)
            ? 'hls'
            : 'mp4';
      safeStreamHeaders = ytDlpMeta.streamUrl ? ytDlpMeta.streamHeaders : undefined;
    } catch {
      safeStreamUrl = undefined;
      safeStreamType = undefined;
      safeStreamHeaders = undefined;
    }
  }

  return {
    title: finalTitle,
    uploader: finalUploader,
    durationSec: ytDlpMeta.durationSec || oembed.durationSec || og.durationSec,
    thumbnail: finalThumbnail,
    extractor: ytDlpMeta.extractor,
    platformLabel: ytDlpMeta.platformLabel || oembed.platformLabel || og.platformLabel,
    canConvertDirectly: safeDirectMediaUrl ? true : ytDlpMeta.canConvertDirectly,
    reasonCode: safeDirectMediaUrl ? undefined : ytDlpMeta.reasonCode,
    warningMessage: safeDirectMediaUrl
      ? undefined
      : resolveInspectWarningMessage({
          reasonCode: ytDlpMeta.reasonCode,
          warningMessage: ytDlpMeta.warningMessage,
          hasPreview,
        }),
    directMediaUrl: safeDirectMediaUrl,
    streamUrl: safeStreamUrl,
    streamType: safeStreamType,
    streamHeaders: safeStreamHeaders,
  };
}

export async function fetchSafeThumbnail(rawUrl: string): Promise<{ buffer: Buffer; contentType: string }> {
  const MAX_THUMB_BYTES = 5 * 1024 * 1024;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const parsed = new URL(rawUrl);
    const { response } = await fetchWithSafeRedirects(rawUrl, controller.signal, {
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      Referer: `${parsed.protocol}//${parsed.host}/`,
    });
    if (!response.ok) {
      throw new Error('Rasm yuklanmadi.');
    }
    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) {
      throw new Error('Rasm formati emas.');
    }
    const lengthHeader = response.headers.get('content-length');
    if (lengthHeader && Number.parseInt(lengthHeader, 10) > MAX_THUMB_BYTES) {
      throw new Error('Rasm hajmi juda katta.');
    }
    const arrBuf = await response.arrayBuffer();
    if (arrBuf.byteLength > MAX_THUMB_BYTES) {
      throw new Error('Rasm hajmi juda katta.');
    }
    return { buffer: Buffer.from(arrBuf), contentType };
  } finally {
    clearTimeout(timer);
  }
}

async function downloadWithYtDlp(job: ConversionJob): Promise<string> {
  if (!job.sourceUrl) {
    throw new Error('Video havolasi topilmadi.');
  }
  await assertSafeRemoteUrl(job.sourceUrl);
  ensureTempDir();

  const ytRunner = await ensureYtDlpReady();
  if (!ytRunner) {
    throw new Error('Havola yuklovchi komponent (yt-dlp) ishga tushmadi. To‘g‘ridan-to‘g‘ri .mp4/.webm havolasi yoki fayl yuklashdan foydalaning.');
  }

  job.status = 'downloading';
  job.stageLabel = 'Platformadan video olinmoqda';
  job.progress = 6;
  job.updatedAt = Date.now();

  const outputTemplate = resolveSafePath(JOB_TEMP_DIR, `${job.id}-ytdlp.%(ext)s`);
  const cookiesPath = getOptionalCookiesPath();
  const jsRuntime = getJsRuntimeArg();

  const runAttempt = async (formatSelector: string, useCustomUserAgent = true): Promise<void> => {
    const args = [
      ...ytRunner.prefixArgs,
      '--no-playlist',
      '--newline',
      '--no-warnings',
      '--max-filesize', '150M',
      '--socket-timeout', '15',
      '--retries', '2',
      '--fragment-retries', '2',
      '--extractor-retries', '2',
      ...buildYtDlpCommonArgs(useCustomUserAgent),
      '--js-runtimes', jsRuntime,
      '--progress-template', 'download:OVF_PCT:%(progress._percent_str)s',
      '--format', formatSelector,
    ];

    if (job.format === 'mp4') {
      args.push('--merge-output-format', 'mp4');
    }

    if (cookiesPath) {
      args.push('--cookies', cookiesPath);
    }

    args.push('-o', outputTemplate, '--', job.sourceUrl!);

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(ytRunner.command, args, { shell: false });
      activeProcesses.set(job.id, proc);

      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        reject(new Error('Platformadan yuklash vaqti tugadi.'));
      }, 120_000);

      proc.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        if (stdout.length < 32 * 1024) {
          stdout += text;
        }
        const match = text.match(/OVF_PCT:\s*([\d.]+)%/);
        if (match) {
          const pct = Number.parseFloat(match[1]);
          if (Number.isFinite(pct)) {
            job.progress = 6 + Math.min(34, (pct / 100) * 34);
            job.updatedAt = Date.now();
          }
        }
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 64 * 1024) {
          stderr += chunk.toString();
        }
      });

      proc.on('error', () => {
        clearTimeout(timer);
        activeProcesses.delete(job.id);
        reject(new Error('Platforma yuklovchisi ishga tushmadi.'));
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        activeProcesses.delete(job.id);
        if (jobs.get(job.id)?.status === 'cancelled') {
          reject(new Error('Bekor qilindi'));
          return;
        }
        const combined = `${stderr}\n${stdout}`;
        if (/file is larger than max-filesize/i.test(combined)) {
          const mapped = mapYtDlpError(combined);
          reject(Object.assign(new Error(mapped.message), { code: mapped.code }));
          return;
        }
        if (code === 0) {
          resolve();
        } else {
          const mapped = mapYtDlpError(combined);
          reject(Object.assign(new Error(mapped.message), { code: mapped.code }));
        }
      });
    });
  };

  const primaryFormat = buildYtDlpFormatSelector(job.format, job.mp4Preset);
  try {
    await runAttempt(primaryFormat, true);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    const active = jobs.get(job.id)?.status !== 'cancelled';
    if (active && !isYouTubeUrl(job.sourceUrl!) && (code === 'HTTP_410' || code === 'FORBIDDEN')) {
      await runAttempt(primaryFormat, false);
    } else if (active && job.format === 'mp4' && code === 'FORMAT_UNAVAILABLE') {
      await runAttempt('b/bv*+ba/best', true);
    } else {
      throw err;
    }
  }

  const prefix = `${job.id}-ytdlp.`;
  const found = fs.readdirSync(JOB_TEMP_DIR).find(
    (name) =>
      name.startsWith(prefix) &&
      !name.endsWith('.part') &&
      !name.endsWith('.ytdl') &&
      !name.endsWith('.temp')
  );
  if (!found) {
    throw new Error('Yuklangan video fayli topilmadi. Havolani tekshirib qayta urinib ko‘ring.');
  }
  return resolveSafePath(JOB_TEMP_DIR, found);
}

export async function runConversionJob(jobId: string, useYtDlp = false): Promise<void> {
  const job = jobs.get(jobId);
  if (!job) return;

  try {
    ensureTempDir();

    if (job.sourceType === 'url' && !job.inputPath) {
      if (useYtDlp) {
        try {
          job.inputPath = await downloadWithYtDlp(job);
        } catch (err) {
          const code = (err as { code?: string })?.code;
          const fallbackEligible =
            code === 'HTTP_410' ||
            code === 'FORBIDDEN' ||
            code === 'UNSUPPORTED_URL' ||
            code === 'YTDLP_ERROR';
          if (fallbackEligible && job.sourceUrl && jobs.get(jobId)?.status !== 'cancelled') {
            const og = await fetchOpenGraphMetadata(job.sourceUrl);
            if (og.directMediaUrl) {
              job.inputPath = await downloadDirectUrl(job, og.directMediaUrl);
            } else {
              throw err;
            }
          } else {
            throw err;
          }
        }
      } else {
        job.inputPath = await downloadDirectUrl(job);
      }
    }

    if (!job.inputPath || !fs.existsSync(job.inputPath)) {
      throw new Error('Manba fayl topilmadi.');
    }

    if (jobs.get(jobId)?.status === 'cancelled') return;

    job.status = 'probing';
    job.stageLabel = 'Fayl tahlil qilinmoqda';
    job.progress = Math.max(job.progress, job.sourceType === 'url' ? 38 : 12);
    job.updatedAt = Date.now();

    const inputInfo = await probeMediaFile(job.inputPath);
    job.inputInfo = inputInfo;

    if (job.format === 'mp3' && !inputInfo.hasAudio) {
      throw new Error('Bu videoda audio oqimi topilmadi, shuning uchun MP3 ga aylantirib bo‘lmaydi.');
    }
    if (job.format === 'mp4' && !inputInfo.hasVideo) {
      throw new Error('Bu faylda video oqimi yo‘q. Uni MP3 formatiga aylantiring.');
    }

    if (typeof job.trimStartSec === 'number' && inputInfo.durationSec > 0 && job.trimStartSec >= inputInfo.durationSec) {
      throw new Error('Kesish boshlanish vaqti video davomiyligidan katta.');
    }

    const effectiveStart = typeof job.trimStartSec === 'number' && job.trimStartSec > 0 ? job.trimStartSec : 0;
    const effectiveEnd =
      typeof job.trimEndSec === 'number' && job.trimEndSec > effectiveStart
        ? Math.min(job.trimEndSec, inputInfo.durationSec || job.trimEndSec)
        : inputInfo.durationSec;
    const targetDuration = Math.max(0.5, effectiveEnd - effectiveStart);

    const outputPath = resolveSafePath(JOB_TEMP_DIR, `${job.id}-output.${job.format}`);
    job.outputPath = outputPath;

    const ffmpegArgs = buildFfmpegArgs({
      inputPath: job.inputPath,
      outputPath,
      format: job.format,
      mp3Bitrate: job.mp3Bitrate,
      mp4Preset: job.mp4Preset,
      trimStartSec: job.trimStartSec,
      trimEndSec: job.trimEndSec,
      hasVideo: inputInfo.hasVideo,
    });

    if (jobs.get(jobId)?.status === 'cancelled') return;

    const startPct = job.sourceType === 'url' ? 42 : 18;
    job.status = 'converting';
    job.stageLabel = job.format === 'mp3' ? 'MP3 ga aylantirilmoqda' : 'MP4 ga aylantirilmoqda';
    job.progress = startPct;
    job.updatedAt = Date.now();

    await new Promise<void>((resolve, reject) => {
      const proc = spawn('ffmpeg', ffmpegArgs, { shell: false });
      activeProcesses.set(job.id, proc);

      let stderr = '';
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        reject(new Error('Aylantirish vaqti tugadi. Qisqaroq video yoki kichikroq sifat tanlang.'));
      }, 120_000);

      proc.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        const match = text.match(/out_time_ms=(\d+)/);
        if (match && targetDuration > 0) {
          const outSeconds = Number.parseInt(match[1], 10) / 1_000_000;
          const ratio = Math.max(0, Math.min(1, outSeconds / targetDuration));
          job.progress = startPct + ratio * (96 - startPct);
          job.updatedAt = Date.now();
        }
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      proc.on('error', () => {
        clearTimeout(timer);
        activeProcesses.delete(job.id);
        reject(new Error('FFmpeg konverteri ishga tushmadi.'));
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        activeProcesses.delete(job.id);
        if (jobs.get(jobId)?.status === 'cancelled') {
          reject(new Error('Bekor qilindi'));
          return;
        }
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(stderr ? 'Faylni aylantirishda xatolik yuz berdi. Boshqa sifat yoki fayl bilan urinib ko‘ring.' : 'Aylantirish yakunlanmadi.'));
        }
      });
    });

    if (jobs.get(jobId)?.status === 'cancelled') return;

    const outputInfo = await probeMediaFile(outputPath);
    job.outputInfo = outputInfo;
    job.status = 'completed';
    job.stageLabel = 'Tayyor';
    job.progress = 100;
    job.completedAt = Date.now();
    job.updatedAt = Date.now();
  } catch (err) {
    if (jobs.get(jobId)?.status === 'cancelled') return;
    job.status = 'failed';
    job.stageLabel = 'Xatolik yuz berdi';
    job.error = err instanceof Error ? err.message : 'Kutilmagan xatolik yuz berdi.';
    job.updatedAt = Date.now();
  }
}

export function cleanPathSafe(dirPath: string): string {
  return path.resolve(dirPath);
}
