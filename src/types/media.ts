export type OutputFormat = 'mp3' | 'mp4';
export type Mp3Bitrate = 128 | 192 | 256 | 320;
export type Mp4Preset = 'original' | '1080p' | '720p' | '480p' | '360p';
export type SourceMode = 'upload' | 'url';

export type JobStatus =
  | 'queued'
  | 'downloading'
  | 'probing'
  | 'converting'
  | 'completed'
  | 'failed'
  | 'cancelled';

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

export interface ServerCapabilities {
  ffmpeg: boolean;
  ffprobe: boolean;
  ytDlp: boolean;
  maxFileSizeMb: number;
  supportedFormats: OutputFormat[];
  mp3Bitrates: Mp3Bitrate[];
  mp4Presets: Mp4Preset[];
}

export interface ConversionJobDto {
  id: string;
  status: JobStatus;
  stageLabel: string;
  progress: number;
  sourceType: 'upload' | 'url' | 'sample';
  sourceTitle: string;
  sourcePlatform: string;
  format: OutputFormat;
  mp3Bitrate: Mp3Bitrate;
  mp4Preset: Mp4Preset;
  trimStartSec?: number;
  trimEndSec?: number;
  downloadName: string;
  inputInfo?: MediaProbeInfo;
  outputInfo?: MediaProbeInfo;
  error?: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  streamUrl?: string;
  downloadUrl?: string;
}

export interface InspectUrlResult {
  url: string;
  platform: string;
  platformLabel: string;
  canConvertDirectly: boolean;
  reasonCode?: string;
  fileSizeBytes?: number;
  contentType?: string;
  suggestedTitle: string;
  title?: string;
  uploader?: string;
  durationSec?: number;
  thumbnail?: string;
  thumbnailProxyUrl?: string;
  extractor?: string;
  streamUrl?: string;
  streamProxyUrl?: string;
  streamDownloadUrl?: string;
  streamType?: 'mp4' | 'hls' | 'stream';
  warningMessage?: string;
  message: string;
}

export interface HistoryEntry {
  id: string;
  sourceTitle: string;
  sourcePlatform: string;
  format: OutputFormat;
  qualityLabel: string;
  durationSec: number;
  fileSizeBytes: number;
  downloadName: string;
  downloadUrl: string;
  streamUrl: string;
  createdAt: number;
}
