import ipaddress
import os
import socket
from typing import Any, Optional
from urllib.parse import urlparse

import uvicorn
import yt_dlp
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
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

app = FastAPI(title="Universal Video Downloader API")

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


@app.get("/", response_model=HealthResponse)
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
