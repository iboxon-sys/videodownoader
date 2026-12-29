import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Download, ExternalLink, Loader2 } from 'lucide-react';
import { getPlatformEmbedUrl, isSafeExternalHref } from '../utils/media';

interface StreamPreviewPlayerProps {
  originalUrl: string;
  title: string;
  posterUrl?: string;
  streamUrl?: string;
  streamProxyUrl?: string;
  streamDownloadUrl?: string;
  streamType?: 'mp4' | 'hls' | 'stream';
  onConvertMp4Fallback?: () => void;
  isConverting?: boolean;
}

const HUMAN_PLAYBACK_ERROR =
  "Ushbu platforma oqimni serverdan to'g'ridan-to'g'ri bermadi";

export function StreamPreviewPlayer({
  originalUrl,
  title,
  posterUrl,
  streamUrl,
  streamProxyUrl,
  streamDownloadUrl,
  streamType,
  onConvertMp4Fallback,
  isConverting = false,
}: StreamPreviewPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [activeSrc, setActiveSrc] = useState<string>(() => streamUrl || streamProxyUrl || '');
  const [usedProxyFallback, setUsedProxyFallback] = useState(false);
  const [useEmbedFallback, setUseEmbedFallback] = useState<boolean>(() => !(streamUrl || streamProxyUrl));
  const [playbackError, setPlaybackError] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  const isHls =
    streamType === 'hls' || /\.m3u8(\?|$)/i.test(activeSrc || streamUrl || '');
  const safeOriginalUrl = isSafeExternalHref(originalUrl) ? originalUrl : undefined;
  const hostName = typeof window !== 'undefined' ? window.location.hostname : undefined;
  const embedInfo = getPlatformEmbedUrl(originalUrl, hostName);
  const hasDirectStream = Boolean(streamUrl || streamProxyUrl);

  useEffect(() => {
    setActiveSrc(streamUrl || streamProxyUrl || '');
    setUsedProxyFallback(false);
    setUseEmbedFallback(!(streamUrl || streamProxyUrl));
    setPlaybackError(false);
  }, [originalUrl, streamUrl, streamProxyUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeSrc || useEmbedFallback || playbackError) return;

    let hls: Hls | null = null;
    let cancelled = false;

    const tryAutoPlay = () => {
      if (cancelled) return;
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (cancelled) return;
          video.muted = true;
          video.play().catch(() => {
            // Browser blocked even muted autoplay; user can press play manually
          });
        });
      }
    };

    const onLoadedMetadata = () => {
      tryAutoPlay();
    };

    video.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });

    if (isHls) {
      if (Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          tryAutoPlay();
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          if (!usedProxyFallback && streamProxyUrl && activeSrc !== streamProxyUrl) {
            setUsedProxyFallback(true);
            setActiveSrc(streamProxyUrl);
          } else if (embedInfo) {
            setUseEmbedFallback(true);
          } else {
            setPlaybackError(true);
          }
        });
        hls.loadSource(activeSrc);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = activeSrc;
        tryAutoPlay();
      } else if (embedInfo) {
        setUseEmbedFallback(true);
      } else {
        setPlaybackError(true);
      }
    } else {
      video.src = activeSrc;
      tryAutoPlay();
    }

    return () => {
      cancelled = true;
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      if (hls) {
        hls.destroy();
      }
    };
  }, [activeSrc, embedInfo, isHls, playbackError, streamProxyUrl, useEmbedFallback, usedProxyFallback]);

  const handleVideoError = () => {
    if (!usedProxyFallback && streamProxyUrl && activeSrc !== streamProxyUrl) {
      setUsedProxyFallback(true);
      setActiveSrc(streamProxyUrl);
      return;
    }
    if (embedInfo) {
      setUseEmbedFallback(true);
      return;
    }
    setPlaybackError(true);
  };

  const handleDownloadMp4 = async () => {
    if (isHls && onConvertMp4Fallback) {
      onConvertMp4Fallback();
      return;
    }

    const downloadName = `${(title || 'video').replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim().slice(0, 72) || 'video'}.mp4`;

    if (streamDownloadUrl) {
      const link = document.createElement('a');
      link.href = streamDownloadUrl;
      link.download = downloadName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      return;
    }

    if (!streamUrl) {
      onConvertMp4Fallback?.();
      return;
    }

    setIsDownloading(true);
    try {
      const response = await fetch(streamUrl, { mode: 'cors' });
      if (!response.ok) throw new Error('Download failed');
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = downloadName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 15_000);
    } catch {
      const link = document.createElement('a');
      link.href = streamUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      setIsDownloading(false);
    }
  };

  const showDirectVideo = hasDirectStream && !useEmbedFallback && !playbackError && Boolean(activeSrc);
  const showEmbedPlayer = (!hasDirectStream || useEmbedFallback) && Boolean(embedInfo);

  return (
    <div data-testid="stream-preview-player" className="mt-3.5">
      {showDirectVideo ? (
        <div className="overflow-hidden rounded-xl bg-[#111312]">
          <video
            ref={videoRef}
            controls
            autoPlay
            playsInline
            preload="auto"
            poster={posterUrl}
            onError={handleVideoError}
            className="block w-full max-h-[280px] aspect-video bg-[#111312] object-contain"
          />
        </div>
      ) : showEmbedPlayer && embedInfo ? (
        <div className="overflow-hidden rounded-xl bg-[#111312]">
          <iframe
            src={embedInfo.embedUrl}
            title={title || embedInfo.label}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="strict-origin-when-cross-origin"
            className="block w-full aspect-video max-h-[300px] border-0 bg-[#111312]"
          />
        </div>
      ) : (
        <p className="rounded-lg border border-[rgba(154,91,19,0.2)] bg-[#FEF6E7] px-3.5 py-2.5 text-xs leading-relaxed text-[#9A5B13]">
          {HUMAN_PLAYBACK_ERROR}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        {showDirectVideo && (
          <button
            type="button"
            onClick={handleDownloadMp4}
            disabled={isDownloading || isConverting}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-[#132620] px-4 text-xs font-semibold text-white hover:bg-[#1B4D3E] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            {(isDownloading || isConverting) ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Yuklab olish (MP4)
          </button>
        )}

        {safeOriginalUrl && (
          <a
            href={safeOriginalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[rgba(19,38,32,0.16)] bg-white px-3.5 text-xs font-medium text-[#132620] hover:bg-[#F1F3F2] transition-colors whitespace-nowrap"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            Saytda ochish
          </a>
        )}
      </div>
    </div>
  );
}
