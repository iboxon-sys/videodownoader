import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  ExternalLink,
  Film,
  Link2,
  Loader2,
  Music2,
  RotateCcw,
  Scissors,
  Snowflake,
  Upload,
  X,
} from 'lucide-react';
import type {
  ConversionJobDto,
  HistoryEntry,
  InspectUrlResult,
  MediaProbeInfo,
  Mp3Bitrate,
  Mp4Preset,
  OutputFormat,
  ServerCapabilities,
  SourceMode,
} from '../types/media';
import {
  MP3_BITRATE_OPTIONS,
  MP4_PRESET_OPTIONS,
  buildBlockedInspectResult,
  detectPlatform,
  estimateOutputSizeBytes,
  formatBytes,
  formatDuration,
  getInstantThumbnailPreview,
  getNewYearCountdown,
  getQualityLabel,
  getRenderBackendBaseUrl,
  isSafeExternalHref,
  mapRemoteInfoToInspectResult,
  validateTrimRange,
  type RemoteVideoInfoPayload,
} from '../utils/media';
import { StreamPreviewPlayer } from './StreamPreviewPlayer';

interface ConverterStudioProps {
  capabilities: ServerCapabilities | null;
  sourceMode: SourceMode;
  onSourceModeChange: (mode: SourceMode) => void;
  fileInputTrigger: number;
  onJobCompleted: (entry: HistoryEntry) => void;
  snowEnabled: boolean;
  onToggleSnow: () => void;
}

const MAX_UPLOAD_MB = 150;

export function ConverterStudio({
  capabilities,
  sourceMode,
  onSourceModeChange,
  fileInputTrigger,
  onJobCompleted,
  snowEnabled,
  onToggleSnow,
}: ConverterStudioProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const completedJobIdsRef = useRef<Set<string>>(new Set());

  const [urlInput, setUrlInput] = useState('');
  const [inspectResult, setInspectResult] = useState<InspectUrlResult | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const lastInspectedUrlRef = useRef<string>('');
  const inspectAbortRef = useRef<AbortController | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isSampleFile, setIsSampleFile] = useState(false);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [isProbing, setIsProbing] = useState(false);
  const [fileInfo, setFileInfo] = useState<MediaProbeInfo | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [format, setFormat] = useState<OutputFormat>('mp3');
  const [mp3Bitrate, setMp3Bitrate] = useState<Mp3Bitrate>(192);
  const [mp4Preset, setMp4Preset] = useState<Mp4Preset>('720p');
  const [showTrim, setShowTrim] = useState(false);
  const [trimStart, setTrimStart] = useState('');
  const [trimEnd, setTrimEnd] = useState('');

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<ConversionJobDto | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [countdown, setCountdown] = useState(() => getNewYearCountdown());

  const detectedPlatform = detectPlatform(urlInput);
  const maxFileSizeMb = capabilities?.maxFileSizeMb ?? MAX_UPLOAD_MB;

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCountdown(getNewYearCountdown());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const isJobRunning =
    activeJob !== null &&
    (activeJob.status === 'queued' ||
      activeJob.status === 'downloading' ||
      activeJob.status === 'probing' ||
      activeJob.status === 'converting');

  // External upload trigger from Header CTA
  useEffect(() => {
    if (fileInputTrigger > 0) {
      onSourceModeChange('upload');
      setTimeout(() => {
        fileInputRef.current?.click();
      }, 60);
    }
  }, [fileInputTrigger, onSourceModeChange]);

  // Track elapsed time while converting
  useEffect(() => {
    if (!isJobRunning || !activeJob) return;
    const startTime = activeJob.createdAt;
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startTime) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [isJobRunning, activeJob]);

  // Poll active conversion job until terminal state
  useEffect(() => {
    if (!isJobRunning || !activeJob) return;
    const jobId = activeJob.id;
    let cancelled = false;

    const poll = async () => {
      try {
        const res = await fetch(`/api/jobs/${jobId}`);
        if (!res.ok) {
          if (!cancelled) {
            setErrorMessage('Topshiriq holatini olishda xatolik yuz berdi.');
            setActiveJob(null);
          }
          return;
        }
        const data = (await res.json()) as ConversionJobDto;
        if (cancelled) return;
        setActiveJob(data);

        if (data.status === 'failed') {
          setErrorMessage(data.error || 'Aylantirishda xatolik yuz berdi.');
        }

        if (data.status === 'completed' && data.downloadUrl && data.streamUrl && !completedJobIdsRef.current.has(data.id)) {
          completedJobIdsRef.current.add(data.id);
          onJobCompleted({
            id: data.id,
            sourceTitle: data.sourceTitle,
            sourcePlatform: data.sourcePlatform,
            format: data.format,
            qualityLabel: getQualityLabel(data.format, data.mp3Bitrate, data.mp4Preset),
            durationSec: data.outputInfo?.durationSec ?? data.inputInfo?.durationSec ?? 0,
            fileSizeBytes: data.outputInfo?.fileSizeBytes ?? 0,
            downloadName: data.downloadName,
            downloadUrl: data.downloadUrl,
            streamUrl: data.streamUrl,
            createdAt: data.completedAt ?? Date.now(),
          });
        }
      } catch {
        // Keep polling transiently
      }
    };

    const interval = window.setInterval(poll, 450);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [isJobRunning, activeJob, onJobCompleted]);

  const probeUploadedFile = async (file: File) => {
    setIsProbing(true);
    setFileInfo(null);
    setErrorMessage(null);

    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/probe', { method: 'POST', body: formData });
      const data = (await res.json()) as { info?: MediaProbeInfo; error?: string };
      if (!res.ok || !data.info) {
        setErrorMessage(data.error || 'Faylni tahlil qilib bo‘lmadi.');
        return;
      }
      setFileInfo(data.info);
      if (!data.info.hasVideo && data.info.hasAudio) {
        setFormat('mp3');
      }
    } catch {
      setErrorMessage('Faylni tekshirishda tarmoq xatoligi yuz berdi.');
    } finally {
      setIsProbing(false);
    }
  };

  const handleFileSelected = (file: File | null, fromSample = false) => {
    if (!file) return;
    if (file.size > maxFileSizeMb * 1024 * 1024) {
      setErrorMessage(`Fayl hajmi ${maxFileSizeMb} MB chegarasidan oshdi.`);
      return;
    }
    setActiveJob(null);
    setSelectedFile(file);
    setIsSampleFile(fromSample);
    setTrimStart('');
    setTrimEnd('');
    void probeUploadedFile(file);
  };

  const handleLoadSampleVideo = async () => {
    setIsLoadingSample(true);
    setErrorMessage(null);
    setActiveJob(null);
    onSourceModeChange('upload');

    try {
      const res = await fetch('/api/sample-video');
      if (!res.ok) {
        throw new Error('Sinov videosini yuklab bo‘lmadi.');
      }
      const blob = await res.blob();
      const sampleFile = new File([blob], 'sinov-video.mp4', { type: 'video/mp4' });
      handleFileSelected(sampleFile, true);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Sinov videosini yuklab bo‘lmadi.');
    } finally {
      setIsLoadingSample(false);
    }
  };

  const runInspectUrl = async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;

    const detected = detectPlatform(trimmed);
    if (!detected.isValidHttpUrl) {
      setErrorMessage('Iltimos, to‘g‘ri http:// yoki https:// video havolasini kiriting.');
      setInspectResult(null);
      return;
    }

    inspectAbortRef.current?.abort();
    const controller = new AbortController();
    inspectAbortRef.current = controller;

    setErrorMessage(null);
    setThumbnailFailed(false);
    setIsInspecting(true);
    lastInspectedUrlRef.current = trimmed;

    const backendBase = getRenderBackendBaseUrl(import.meta.env.VITE_BACKEND_URL);

    try {
      const res = await fetch(`${backendBase}/info?url=${encodeURIComponent(trimmed)}`, {
        method: 'GET',
        signal: controller.signal,
      });
      let data: RemoteVideoInfoPayload | null = null;
      try {
        data = (await res.json()) as RemoteVideoInfoPayload;
      } catch {
        data = null;
      }
      if (controller.signal.aborted) return;

      const mapped = mapRemoteInfoToInspectResult(trimmed, res.status, data);
      setInspectResult(mapped);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setInspectResult(buildBlockedInspectResult(trimmed));
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsInspecting(false);
      }
    }
  };

  // Auto-inspect any valid pasted/typed video URL so the cover preview appears immediately
  useEffect(() => {
    if (sourceMode !== 'url') return;
    const trimmed = urlInput.trim();
    if (!trimmed) {
      inspectAbortRef.current?.abort();
      lastInspectedUrlRef.current = '';
      setInspectResult(null);
      setIsInspecting(false);
      setThumbnailFailed(false);
      return;
    }

    const detected = detectPlatform(trimmed);
    if (!detected.isValidHttpUrl) return;
    if (trimmed === lastInspectedUrlRef.current) return;

    setInspectResult(null);
    setThumbnailFailed(false);

    const timer = window.setTimeout(() => {
      void runInspectUrl(trimmed);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [urlInput, sourceMode]);

  const handleInspectUrl = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setErrorMessage('Iltimos, avval video havolasini kiriting.');
      return;
    }
    if (isInspecting && lastInspectedUrlRef.current === trimmed) {
      return;
    }
    setActiveJob(null);
    await runInspectUrl(trimmed);
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const trimmed = (text || '').trim();
      if (!trimmed) {
        setErrorMessage('Buferda havola topilmadi.');
        return;
      }
      setActiveJob(null);
      setErrorMessage(null);
      setUrlInput(trimmed);
      setInspectResult(null);
      if (detectPlatform(trimmed).isValidHttpUrl) {
        await runInspectUrl(trimmed);
      }
    } catch {
      setErrorMessage('Buferdan o‘qishga ruxsat berilmadi. Havolani qo‘lda joylashtiring.');
    }
  };

  const handleConvert = async () => {
    setErrorMessage(null);

    if (showTrim) {
      const trimCheck = validateTrimRange(trimStart, trimEnd, fileInfo?.durationSec);
      if (!trimCheck.valid) {
        setErrorMessage(trimCheck.error);
        return;
      }
    }

    const trimCheck = showTrim ? validateTrimRange(trimStart, trimEnd, fileInfo?.durationSec) : { valid: true as const };
    const startSec = trimCheck.valid ? trimCheck.startSec : undefined;
    const endSec = trimCheck.valid ? trimCheck.endSec : undefined;

    if (sourceMode === 'upload') {
      if (!selectedFile) {
        setErrorMessage('Aylantirish uchun avval video yoki audio fayl tanlang.');
        return;
      }

      if (format === 'mp4' && fileInfo && !fileInfo.hasVideo) {
        setErrorMessage('Tanlangan fayl faqat audiodan iborat. Uni MP3 formatiga aylantiring.');
        return;
      }

      setIsSubmitting(true);
      try {
        const formData = new FormData();
        formData.append('file', selectedFile);
        formData.append('format', format);
        formData.append('mp3Bitrate', String(mp3Bitrate));
        formData.append('mp4Preset', mp4Preset);
        formData.append('sourceType', isSampleFile ? 'sample' : 'upload');
        if (startSec !== undefined) formData.append('trimStartSec', String(startSec));
        if (endSec !== undefined) formData.append('trimEndSec', String(endSec));

        const res = await fetch('/api/convert-upload', { method: 'POST', body: formData });
        const data = (await res.json()) as ConversionJobDto & { error?: string };
        if (!res.ok) {
          setErrorMessage(data.error || 'Aylantirishni boshlab bo‘lmadi.');
          return;
        }
        setActiveJob(data);
        setElapsedSec(0);
      } catch {
        setErrorMessage('Server bilan aloqa o‘rnatilmadi. Qayta urinib ko‘ring.');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // URL mode
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setErrorMessage('Iltimos, video havolasini kiriting.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/convert-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: trimmed,
          title: inspectResult?.title || inspectResult?.suggestedTitle,
          format,
          mp3Bitrate,
          mp4Preset,
          trimStartSec: startSec,
          trimEndSec: endSec,
        }),
      });
      const data = (await res.json()) as ConversionJobDto & { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error || 'Bu havolani aylantirib bo‘lmadi.');
        return;
      }
      setActiveJob(data);
      setElapsedSec(0);
    } catch {
      setErrorMessage('Server bilan aloqa o‘rnatilmadi. Qayta urinib ko‘ring.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelJob = async () => {
    if (!activeJob) return;
    const jobId = activeJob.id;
    setActiveJob(null);
    setErrorMessage(null);
    try {
      await fetch(`/api/jobs/${jobId}`, { method: 'DELETE' });
    } catch {
      // Ignore cleanup error
    }
  };

  const handleReset = () => {
    inspectAbortRef.current?.abort();
    lastInspectedUrlRef.current = '';
    setActiveJob(null);
    setErrorMessage(null);
    setSelectedFile(null);
    setFileInfo(null);
    setIsSampleFile(false);
    setInspectResult(null);
    setThumbnailFailed(false);
    setUrlInput('');
    setTrimStart('');
    setTrimEnd('');
  };

  const activeDurationSec =
    sourceMode === 'url' ? (inspectResult?.durationSec ?? 0) : (fileInfo?.durationSec ?? 0);

  const estimatedDuration = (() => {
    if (!activeDurationSec) return 0;
    if (!showTrim) return activeDurationSec;
    const check = validateTrimRange(trimStart, trimEnd, activeDurationSec);
    if (!check.valid) return activeDurationSec;
    const start = check.startSec ?? 0;
    const end = check.endSec ?? activeDurationSec;
    return Math.max(0.5, end - start);
  })();

  const estimatedBytes =
    estimatedDuration > 0
      ? estimateOutputSizeBytes({
          durationSec: estimatedDuration,
          format,
          mp3Bitrate,
          mp4Preset,
          sourceSizeBytes: sourceMode === 'upload' ? fileInfo?.fileSizeBytes : inspectResult?.fileSizeBytes,
        })
      : 0;

  const instantThumbUrl = sourceMode === 'url' ? getInstantThumbnailPreview(urlInput) : null;
  const previewThumbSrc =
    inspectResult?.thumbnailProxyUrl ||
    (inspectResult?.thumbnail && isSafeExternalHref(inspectResult.thumbnail) ? inspectResult.thumbnail : null) ||
    (instantThumbUrl ? `/api/thumbnail?url=${encodeURIComponent(instantThumbUrl)}` : null);
  const showUrlPreviewCard =
    sourceMode === 'url' &&
    Boolean(inspectResult || instantThumbUrl || (isInspecting && detectedPlatform.isValidHttpUrl));

  return (
    <section id="konverter" className="mx-auto max-w-[1160px] px-4 pt-12 pb-14 sm:px-6 sm:pt-16 sm:pb-20 lg:px-8">
      <div className="grid items-start gap-8 lg:grid-cols-12">
        {/* Left column: Headline + Single-elevation Converter Studio */}
        <div className="min-w-0 lg:col-span-8 flex flex-col justify-between">
          <div className="mb-7">
            <div className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-[#4E5E58]">
              <span className="inline-flex items-center gap-1.5 text-[#1B4D3E]">
                <Snowflake className="h-3.5 w-3.5 text-[#C4932E]" aria-hidden="true" />
                {countdown.label}
              </span>
              <span aria-hidden="true" className="text-[#9AB0A7]">·</span>
              <button
                type="button"
                aria-pressed={snowEnabled}
                onClick={onToggleSnow}
                className="text-[#4E5E58] underline decoration-[rgba(19,38,32,0.22)] underline-offset-4 hover:text-[#132620] hover:decoration-[#132620] transition-colors cursor-pointer whitespace-nowrap"
              >
                {snowEnabled ? 'Qorni to‘xtatish' : 'Qorni yoqish'}
              </button>
            </div>
            <h1
              className="font-display text-[clamp(1.9rem,3.1vw,2.75rem)] font-bold leading-[1.09] tracking-[-0.025em] text-[#132620] max-w-[26ch]"
              style={{ textWrap: 'balance' }}
            >
              Videolarni MP3 va MP4 formatiga tez va sifatli aylantiring
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-[#4E5E58] max-w-[60ch]">
              Istalgan video havolasini joylashtiring yoki qurilmangizdagi faylni yuklang — audio ajratib olish, sifatni moslash va qirqib saqlash bitta qulay studiyada.
            </p>
          </div>

          <div className="rounded-2xl border border-[rgba(19,38,32,0.1)] bg-white p-5 sm:p-7 shadow-[0_14px_40px_-20px_rgba(19,38,32,0.16)]">
            {/* Source Mode Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-5 border-b border-[rgba(20,20,22,0.08)]">
              <div
                role="tablist"
                aria-label="Manba turini tanlang"
                className="inline-flex items-center gap-1 rounded-lg bg-[#F0F0EC] p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={sourceMode === 'url'}
                  onClick={() => {
                    onSourceModeChange('url');
                    setErrorMessage(null);
                  }}
                  className={`inline-flex h-9 items-center gap-2 rounded-md px-3.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#D9381E] ${
                    sourceMode === 'url'
                      ? 'bg-white text-[#141416] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#5A5D66] hover:text-[#141416]'
                  }`}
                >
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                  Havola orqali
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sourceMode === 'upload'}
                  onClick={() => {
                    onSourceModeChange('upload');
                    setErrorMessage(null);
                  }}
                  className={`inline-flex h-9 items-center gap-2 rounded-md px-3.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#D9381E] ${
                    sourceMode === 'upload'
                      ? 'bg-white text-[#141416] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#5A5D66] hover:text-[#141416]'
                  }`}
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Fayl yuklash
                </button>
              </div>

              <button
                type="button"
                onClick={handleLoadSampleVideo}
                disabled={isLoadingSample || isJobRunning}
                className="text-sm font-medium text-[#5A5D66] underline decoration-[rgba(20,20,22,0.22)] underline-offset-4 hover:text-[#141416] hover:decoration-[#141416] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {isLoadingSample ? 'Namuna tayyorlanmoqda...' : 'Sinov videosini yuklash'}
              </button>
            </div>

            {/* Source Input Body */}
            <div className="py-5">
              {sourceMode === 'url' ? (
                <div>
                  <label htmlFor="video-url-input" className="block text-sm font-medium text-[#141416] mb-2">
                    Video havolasi
                  </label>
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <input
                      id="video-url-input"
                      type="url"
                      value={urlInput}
                      onChange={(e) => {
                        setUrlInput(e.target.value);
                        setInspectResult(null);
                        setErrorMessage(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleInspectUrl();
                        }
                      }}
                      placeholder="https://example.com/video.mp4 yoki YouTube, TikTok havolasi"
                      className="h-11 flex-1 rounded-lg border border-[rgba(19,38,32,0.18)] bg-white px-3.5 text-sm text-[#132620] placeholder:text-[#6D7D77] focus:border-[#C8282B] focus:ring-2 focus:ring-[#C8282B]/15 focus:outline-none transition-shadow"
                    />
                    <div className="flex gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handlePasteFromClipboard}
                        disabled={isInspecting || isJobRunning}
                        aria-label="Buferdan havola joylashtirish"
                        className="inline-flex h-11 flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg border border-[rgba(19,38,32,0.16)] bg-white px-3.5 text-sm font-medium text-[#132620] hover:bg-[#F1F3F2] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <ClipboardPaste className="h-4 w-4 text-[#4E5E58]" aria-hidden="true" />
                        Joylashtirish
                      </button>
                      <button
                        type="button"
                        onClick={handleInspectUrl}
                        disabled={isInspecting || isJobRunning}
                        className="inline-flex h-11 flex-1 sm:flex-none items-center justify-center gap-2 rounded-lg border border-[rgba(19,38,32,0.16)] bg-[#F1F3F2] px-4 text-sm font-medium text-[#132620] hover:bg-[#E4E9E7] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {isInspecting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                        Tekshirish
                      </button>
                    </div>
                  </div>

                  {/* Live unboxed platform readout */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5A5D66]">
                    {urlInput.trim() ? (
                      <>
                        <span>
                          Aniqlandi: <strong className="font-medium text-[#141416]">{detectedPlatform.label}</strong>
                        </span>
                        {detectedPlatform.isDirectMedia && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>To‘g‘ridan-to‘g‘ri media fayl</span>
                          </>
                        )}
                        {detectedPlatform.videoId && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">ID: {detectedPlatform.videoId}</span>
                          </>
                        )}
                      </>
                    ) : (
                      <span>YouTube · TikTok · Instagram · Vimeo · X · Dailymotion · SoundCloud · Telegram · VK · to‘g‘ridan-to‘g‘ri MP4/WebM</span>
                    )}
                  </div>

                  {/* Instant Video Cover / Inline Stream Player Preview Card */}
                  {showUrlPreviewCard && (
                    <div
                      data-testid="video-preview-card"
                      className="mt-4 rounded-xl bg-[#F7F7F5] p-3.5 sm:p-4"
                    >
                      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start">
                        {!(inspectResult?.streamUrl || inspectResult?.streamProxyUrl) && (
                          <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-lg bg-[#1C1C20] sm:w-44">
                            {previewThumbSrc && !thumbnailFailed ? (
                              <img
                                src={previewThumbSrc}
                                alt={inspectResult?.title || `${detectedPlatform.label} video oblojkasi`}
                                referrerPolicy="no-referrer"
                                onError={() => setThumbnailFailed(true)}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-[#A1A3AB]">
                                {isInspecting ? (
                                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Film className="h-6 w-6" aria-hidden="true" />
                                )}
                                <span className="text-[11px] font-medium">{inspectResult?.platformLabel || detectedPlatform.label}</span>
                              </div>
                            )}

                            {inspectResult?.durationSec && inspectResult.durationSec > 0 ? (
                              <span className="absolute right-2 bottom-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white tabular-nums">
                                {formatDuration(inspectResult.durationSec)}
                              </span>
                            ) : null}
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="line-clamp-2 text-sm font-semibold leading-snug text-[#141416]">
                              {inspectResult?.title || (isInspecting ? 'Video ma’lumotlari va oqim tekshirilmoqda...' : `${detectedPlatform.label} video`)}
                            </p>
                            <button
                              type="button"
                              aria-label="Havolani tozalash"
                              onClick={handleReset}
                              disabled={isJobRunning}
                              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#5A5D66] hover:bg-[#E7E7E2] hover:text-[#141416] transition-colors cursor-pointer"
                            >
                              <X className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5A5D66]">
                            <span>{inspectResult?.platformLabel || detectedPlatform.label}</span>
                            {inspectResult?.durationSec && inspectResult.durationSec > 0 && (inspectResult?.streamUrl || inspectResult?.streamProxyUrl) ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{formatDuration(inspectResult.durationSec)}</span>
                              </>
                            ) : null}
                            {inspectResult?.uploader &&
                              inspectResult.uploader.toLowerCase() !== (inspectResult.platformLabel || detectedPlatform.label).toLowerCase() && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="truncate max-w-[180px]">{inspectResult.uploader}</span>
                              </>
                            )}
                            {inspectResult?.fileSizeBytes ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{formatBytes(inspectResult.fileSizeBytes)}</span>
                              </>
                            ) : null}
                            {isInspecting && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Tekshirilmoqda...</span>
                              </>
                            )}
                          </div>

                          {inspectResult && (
                            <p
                              className={`mt-2 text-xs leading-relaxed ${
                                inspectResult.canConvertDirectly && !inspectResult.warningMessage
                                  ? 'text-[#16794B]'
                                  : inspectResult.warningMessage
                                    ? 'text-[#9A5B13]'
                                    : 'text-[#5A5D66]'
                              }`}
                            >
                              {inspectResult.message}
                            </p>
                          )}

                          {inspectResult && !inspectResult.canConvertDirectly && isSafeExternalHref(inspectResult.url) && (
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              <a
                                href={inspectResult.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#132620] px-3.5 text-xs font-semibold text-white hover:bg-[#1B4D3E] transition-colors whitespace-nowrap"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                Saytda ochish
                              </a>
                            </div>
                          )}
                        </div>
                      </div>

                      {inspectResult && (inspectResult.streamUrl || inspectResult.streamProxyUrl) && (
                        <StreamPreviewPlayer
                          originalUrl={inspectResult.url}
                          title={inspectResult.title || inspectResult.suggestedTitle}
                          posterUrl={previewThumbSrc && !thumbnailFailed ? previewThumbSrc : undefined}
                          streamUrl={inspectResult.streamUrl}
                          streamProxyUrl={inspectResult.streamProxyUrl}
                          streamDownloadUrl={inspectResult.streamDownloadUrl}
                          streamType={inspectResult.streamType}
                          isConverting={isSubmitting || isJobRunning}
                          onConvertMp4Fallback={() => {
                            setFormat('mp4');
                            void handleConvert();
                          }}
                        />
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <input
                    ref={fileInputRef}
                    id="video-file-input"
                    type="file"
                    accept="video/*,audio/*,.mp4,.mov,.webm,.mkv,.avi,.flv,.wmv,.m4v,.3gp,.mp3,.m4a,.wav,.ogg"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      handleFileSelected(f, false);
                      e.target.value = '';
                    }}
                  />

                  {!selectedFile ? (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDragging(true);
                      }}
                      onDragLeave={() => setIsDragging(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDragging(false);
                        const dropped = e.dataTransfer.files?.[0] ?? null;
                        handleFileSelected(dropped, false);
                      }}
                      className={`rounded-xl border border-dashed px-5 py-8 text-center transition-colors ${
                        isDragging
                          ? 'border-[#D9381E] bg-[#FDF1EE]'
                          : 'border-[rgba(20,20,22,0.18)] bg-[#F7F7F5]/65 hover:border-[rgba(20,20,22,0.32)]'
                      }`}
                    >
                      <Upload className="mx-auto h-6 w-6 text-[#5A5D66]" aria-hidden="true" />
                      <p className="mt-3 text-sm font-medium text-[#141416]">
                        Video yoki audio faylni shu yerga tashlang
                      </p>
                      <p className="mt-1 text-xs text-[#5A5D66]">
                        MP4 · MOV · WebM · MKV · AVI · M4V · {maxFileSizeMb} MB gacha
                      </p>
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex h-10 items-center justify-center rounded-lg border border-[rgba(20,20,22,0.16)] bg-white px-4 text-sm font-medium text-[#141416] hover:bg-[#F0F0EC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Fayl tanlash
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#F7F7F5] px-4 py-3.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#141416]">
                          {selectedFile.name}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5A5D66] font-mono tabular-nums">
                          <span>{formatBytes(selectedFile.size)}</span>
                          {isProbing && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-sans">Tahlil qilinmoqda...</span>
                            </>
                          )}
                          {fileInfo && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{formatDuration(fileInfo.durationSec)}</span>
                              {fileInfo.hasVideo && fileInfo.width > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{fileInfo.width}×{fileInfo.height}</span>
                                </>
                              )}
                              {fileInfo.videoCodec && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{fileInfo.videoCodec.toUpperCase()}</span>
                                </>
                              )}
                              {fileInfo.audioCodec && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{fileInfo.audioCodec.toUpperCase()}</span>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={isJobRunning}
                          className="h-9 rounded-lg border border-[rgba(20,20,22,0.14)] bg-white px-3 text-xs font-medium text-[#141416] hover:bg-[#ECECE8] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          Almashtirish
                        </button>
                        <button
                          type="button"
                          aria-label="Tanlangan faylni olib tashlash"
                          onClick={handleReset}
                          disabled={isJobRunning}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#5A5D66] hover:bg-[#E7E7E2] hover:text-[#141416] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Format & Quality Controls */}
            <div className="border-t border-[rgba(20,20,22,0.08)] pt-5">
              <div className="grid gap-5 sm:grid-cols-12 sm:items-end">
                <div className="sm:col-span-5">
                  <span className="block text-xs font-medium text-[#5A5D66] mb-2">
                    Chiqish formati
                  </span>
                  <div role="group" aria-label="Chiqish formati" className="grid grid-cols-2 gap-1 rounded-lg bg-[#F0F0EC] p-1">
                    <button
                      type="button"
                      onClick={() => setFormat('mp3')}
                      disabled={isJobRunning}
                      className={`inline-flex h-9 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        format === 'mp3'
                          ? 'bg-white text-[#141416] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                          : 'text-[#5A5D66] hover:text-[#141416]'
                      }`}
                    >
                      <Music2 className="h-4 w-4" aria-hidden="true" />
                      MP3 Audio
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormat('mp4')}
                      disabled={isJobRunning}
                      className={`inline-flex h-9 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        format === 'mp4'
                          ? 'bg-white text-[#141416] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                          : 'text-[#5A5D66] hover:text-[#141416]'
                      }`}
                    >
                      <Film className="h-4 w-4" aria-hidden="true" />
                      MP4 Video
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-4">
                  <label htmlFor="quality-select" className="block text-xs font-medium text-[#5A5D66] mb-2">
                    {format === 'mp3' ? 'Ovoz sifati (bitreyt)' : 'Video o‘lchami'}
                  </label>
                  {format === 'mp3' ? (
                    <select
                      id="quality-select"
                      value={mp3Bitrate}
                      disabled={isJobRunning}
                      onChange={(e) => setMp3Bitrate(Number(e.target.value) as Mp3Bitrate)}
                      className="h-11 w-full rounded-lg border border-[rgba(20,20,22,0.16)] bg-white px-3 text-sm font-medium text-[#141416] focus:border-[#D9381E] focus:outline-none"
                    >
                      {MP3_BITRATE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label} · {opt.hint.split(' · ')[0]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      id="quality-select"
                      value={mp4Preset}
                      disabled={isJobRunning}
                      onChange={(e) => setMp4Preset(e.target.value as Mp4Preset)}
                      className="h-11 w-full rounded-lg border border-[rgba(20,20,22,0.16)] bg-white px-3 text-sm font-medium text-[#141416] focus:border-[#D9381E] focus:outline-none"
                    >
                      {MP4_PRESET_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="sm:col-span-3 flex sm:justify-end">
                  <button
                    type="button"
                    aria-expanded={showTrim}
                    onClick={() => setShowTrim((v) => !v)}
                    disabled={isJobRunning}
                    className={`inline-flex h-11 w-full sm:w-auto items-center justify-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      showTrim
                        ? 'border-[#141416] bg-[#141416] text-white'
                        : 'border-[rgba(20,20,22,0.14)] bg-white text-[#141416] hover:bg-[#F7F7F5]'
                    }`}
                  >
                    <Scissors className="h-4 w-4" aria-hidden="true" />
                    Kesish
                  </button>
                </div>
              </div>

              {/* Optional Trim Controls */}
              {showTrim && (
                <div className="mt-4 grid gap-4 rounded-xl bg-[#F7F7F5] p-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="trim-start" className="block text-xs font-medium text-[#5A5D66] mb-1.5">
                      Boshlanish vaqti (MM:SS)
                    </label>
                    <input
                      id="trim-start"
                      type="text"
                      value={trimStart}
                      onChange={(e) => setTrimStart(e.target.value)}
                      placeholder="00:00"
                      className="h-10 w-full rounded-lg border border-[rgba(20,20,22,0.14)] bg-white px-3 font-mono text-sm tabular-nums text-[#141416] focus:border-[#D9381E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="trim-end" className="block text-xs font-medium text-[#5A5D66] mb-1.5">
                      Tugash vaqti (MM:SS)
                    </label>
                    <input
                      id="trim-end"
                      type="text"
                      value={trimEnd}
                      onChange={(e) => setTrimEnd(e.target.value)}
                      placeholder={fileInfo?.durationSec ? formatDuration(fileInfo.durationSec) : '00:05'}
                      className="h-10 w-full rounded-lg border border-[rgba(20,20,22,0.14)] bg-white px-3 font-mono text-sm tabular-nums text-[#141416] focus:border-[#D9381E] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Action Row */}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
                <div className="text-xs text-[#5A5D66] tabular-nums">
                  {estimatedBytes > 0 ? (
                    <span>
                      Taxminiy hajm: <strong className="font-mono font-medium text-[#141416]">{formatBytes(estimatedBytes)}</strong>
                      {' · '}
                      <span className="font-mono">{formatDuration(estimatedDuration)}</span>
                    </span>
                  ) : (
                    <span>
                      {format === 'mp3' ? `MP3 · ${mp3Bitrate} kbps · 44.1 kHz Stereo` : `MP4 · ${getQualityLabel(format, mp3Bitrate, mp4Preset)} · H.264 / AAC`}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleConvert}
                  disabled={isSubmitting || isJobRunning || isProbing}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-[#C8282B] px-6 text-sm font-semibold text-white hover:bg-[#A91E21] active:scale-[0.99] transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 shadow-[0_8px_18px_-8px_rgba(200,40,43,0.65)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#132620]"
                >
                  {(isSubmitting || isJobRunning) && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  {sourceMode === 'url' && inspectResult && !inspectResult.canConvertDirectly && !isJobRunning
                    ? 'Baribir urinib ko‘rish'
                    : format === 'mp3'
                      ? 'MP3 ga aylantirish'
                      : 'MP4 ga aylantirish'}
                </button>
              </div>
            </div>

            {/* Error State */}
            {errorMessage && (
              <div
                role="alert"
                className="mt-5 flex items-start gap-3 rounded-xl border border-[rgba(185,28,28,0.22)] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p className="leading-relaxed">{errorMessage}</p>
              </div>
            )}

            {/* Active Conversion Progress */}
            {isJobRunning && activeJob && (
              <div className="mt-5 border-t border-[rgba(20,20,22,0.08)] pt-5" aria-live="polite">
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span className="font-medium text-[#141416]">{activeJob.stageLabel}</span>
                  <div className="flex items-center gap-3 font-mono text-xs text-[#5A5D66] tabular-nums">
                    <span>{elapsedSec}s</span>
                    <span className="font-semibold text-[#141416]">{activeJob.progress}%</span>
                  </div>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#ECECE8]">
                  <div
                    className="h-full rounded-full bg-[#D9381E] transition-[width] duration-300"
                    style={{ width: `${Math.max(4, Math.min(100, activeJob.progress))}%` }}
                  />
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={handleCancelJob}
                    className="text-xs font-medium text-[#5A5D66] hover:text-[#B91C1C] transition-colors cursor-pointer"
                  >
                    Bekor qilish
                  </button>
                </div>
              </div>
            )}

            {/* Completed Result Preview & Download */}
            {activeJob && activeJob.status === 'completed' && activeJob.streamUrl && activeJob.downloadUrl && (
              <div
                data-testid="conversion-result"
                className="mt-5 border-t border-[rgba(20,20,22,0.08)] pt-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#16794B]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Fayl tayyor</span>
                  </div>
                  <div className="text-xs text-[#5A5D66] font-mono tabular-nums">
                    {activeJob.format.toUpperCase()}
                    {' · '}
                    {getQualityLabel(activeJob.format, activeJob.mp3Bitrate, activeJob.mp4Preset)}
                    {activeJob.outputInfo?.fileSizeBytes ? ` · ${formatBytes(activeJob.outputInfo.fileSizeBytes)}` : ''}
                    {activeJob.outputInfo?.durationSec ? ` · ${formatDuration(activeJob.outputInfo.durationSec)}` : ''}
                  </div>
                </div>

                <div className="mt-3">
                  {activeJob.format === 'mp3' ? (
                    <audio
                      controls
                      preload="metadata"
                      src={activeJob.streamUrl}
                      className="w-full h-11"
                    />
                  ) : (
                    <video
                      controls
                      preload="metadata"
                      src={activeJob.streamUrl}
                      className="w-full max-h-[340px] rounded-xl bg-[#141416]"
                    />
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <span className="truncate text-sm font-medium text-[#141416] max-w-[280px]">
                    {activeJob.downloadName}
                  </span>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleReset}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[rgba(20,20,22,0.14)] bg-white px-4 text-sm font-medium text-[#141416] hover:bg-[#F7F7F5] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Yangi fayl
                    </button>
                    <a
                      href={activeJob.downloadUrl}
                      download={activeJob.downloadName}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#141416] px-5 text-sm font-semibold text-white hover:bg-[#2A2A2F] transition-colors whitespace-nowrap"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      Yuklab olish
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right column: Festive winter studio editorial panel */}
        <aside className="min-w-0 lg:col-span-4 flex flex-col gap-5">
          <div className="flex flex-col overflow-hidden rounded-2xl border border-[rgba(19,38,32,0.1)] bg-white shadow-[0_14px_40px_-20px_rgba(19,38,32,0.14)]">
            <div className="relative aspect-[4/3] lg:aspect-[4/4.2] overflow-hidden bg-[#E5EAE7]">
              <img
                src="/src/assets/images/winter_studio_console_1798529684283.jpg"
                alt="Qishki bayramona studiya quloqchinlari, audio boshqaruv diski, archa shoxi va iliq chiroqlar"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#132620]/75 via-[#132620]/25 to-transparent p-5">
                <p className="text-xs font-medium text-[#E6C66E]">Qishki mavsum · 2027</p>
                <p className="mt-0.5 font-display text-base font-semibold leading-snug text-white">
                  Bayramona videolardan tiniq audio va klip
                </p>
              </div>
            </div>
            <div className="p-5 sm:p-6">
              <p className="font-display text-lg font-semibold leading-snug text-[#132620]">
                Toza ovoz va tiniq tasvir
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-[#4E5E58]">
                Har bir fayl FFmpeg dvigateli yordamida qayta kodlanadi, natija esa yuklab olishdan oldin brauzerning o‘zida tinglab yoki ko‘rib chiqiladi.
              </p>
              <div className="mt-5 grid grid-cols-3 gap-3 border-t border-[rgba(19,38,32,0.09)] pt-4">
                <div>
                  <p className="font-mono text-base font-medium text-[#132620] tabular-nums">320 kbps</p>
                  <p className="mt-0.5 text-[11px] text-[#4E5E58]">Maks. MP3</p>
                </div>
                <div>
                  <p className="font-mono text-base font-medium text-[#132620] tabular-nums">1080p</p>
                  <p className="mt-0.5 text-[11px] text-[#4E5E58]">H.264 MP4</p>
                </div>
                <div>
                  <p className="font-mono text-base font-medium text-[#1B4D3E] tabular-nums">1000+</p>
                  <p className="mt-0.5 text-[11px] text-[#4E5E58]">Platforma</p>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
