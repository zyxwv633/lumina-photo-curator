from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Tuple

from PIL import Image, ImageOps

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except Exception:
    pass

from ..config import PREVIEW_DIR, THUMB_DIR, ensure_data_dirs

FFMPEG_BIN = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"


def thumb_path(photo_id: str) -> Path:
    return THUMB_DIR / f"{photo_id}.webp"


def preview_path(photo_id: str) -> Path:
    return PREVIEW_DIR / f"{photo_id}.webp"


def open_oriented_image(path: Path, rotation: int = 0) -> Image.Image:
    with Image.open(path) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGB")
        else:
            img = img.copy()
        rot = int(rotation or 0) % 360
        if rot in (90, 180, 270):
            img = img.rotate(-rot, expand=True)
        return img


def extract_video_frame(video_path: Path, out_jpg: Path) -> bool:
    if not Path(FFMPEG_BIN).exists():
        return False
    try:
        cmd = [
            FFMPEG_BIN,
            "-y",
            "-ss", "00:00:01",
            "-i", str(video_path),
            "-vframes", "1",
            "-q:v", "3",
            str(out_jpg),
        ]
        res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
        if res.returncode != 0 or not out_jpg.exists():
            # Retry at t=0 for very short videos
            cmd[3] = "00:00:00"
            res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
        return res.returncode == 0 and out_jpg.exists()
    except Exception:
        return False


def generate_thumbnails(
    photo_id: str,
    source_path: Path,
    media_type: str = "photo",
    make_preview: bool = False,
    rotation: int = 0,
    force: bool = False,
) -> Tuple[int | None, int | None, Image.Image | None]:
    """
    Generates a 440px WebP thumbnail (and optionally 1600px preview).
    Returns (orig_width, orig_height, rgb_thumb_image_for_analysis).
    """
    ensure_data_dirs()
    t_out = thumb_path(photo_id)
    p_out = preview_path(photo_id)

    img: Image.Image | None = None
    tmp_frame: Path | None = None
    try:
        if media_type == "video":
            tmp_frame = THUMB_DIR / f".tmp_{photo_id}.jpg"
            if not extract_video_frame(source_path, tmp_frame):
                return None, None, None
            img = open_oriented_image(tmp_frame, rotation=rotation)
        else:
            img = open_oriented_image(source_path, rotation=rotation)

        orig_w, orig_h = img.size
        rgb = img.convert("RGB")

        if make_preview and (force or not p_out.exists()):
            prev = rgb.copy()
            prev.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
            prev.save(p_out, "WEBP", quality=85, method=4)

        thumb = rgb.copy()
        thumb.thumbnail((440, 440), Image.Resampling.LANCZOS)
        if force or not t_out.exists():
            thumb.save(t_out, "WEBP", quality=80, method=4)

        return orig_w, orig_h, thumb
    except Exception:
        return None, None, None
    finally:
        if tmp_frame and tmp_frame.exists():
            try:
                tmp_frame.unlink()
            except OSError:
                pass


def ensure_preview(photo_id: str, source_path: Path, media_type: str = "photo", rotation: int = 0) -> Path | None:
    p_out = preview_path(photo_id)
    if p_out.exists():
        return p_out
    if not source_path.exists():
        t_out = thumb_path(photo_id)
        return t_out if t_out.exists() else None
    generate_thumbnails(photo_id, source_path, media_type=media_type, make_preview=True, rotation=rotation)
    if p_out.exists():
        return p_out
    t_out = thumb_path(photo_id)
    return t_out if t_out.exists() else None


def ensure_thumb(photo_id: str, source_path: Path, media_type: str = "photo", rotation: int = 0) -> Path | None:
    t_out = thumb_path(photo_id)
    if t_out.exists():
        return t_out
    if not source_path.exists():
        return None
    generate_thumbnails(photo_id, source_path, media_type=media_type, make_preview=False, rotation=rotation)
    return t_out if t_out.exists() else None
