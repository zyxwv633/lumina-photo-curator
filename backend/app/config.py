from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("LUMINA_DATA_DIR", str(BASE_DIR / "data")))
DB_PATH = DATA_DIR / "lumina.db"
THUMB_DIR = DATA_DIR / "thumbnails" / "thumb"
PREVIEW_DIR = DATA_DIR / "thumbnails" / "preview"
FACES_DIR = DATA_DIR / "thumbnails" / "faces"
PICKER_DIR = DATA_DIR / "picker_imports"
EXPORTS_DIR = DATA_DIR / "exports"
OAUTH_CLIENT_PATH = DATA_DIR / "oauth_client.json"

DEFAULT_FLICKR_ORGANIZED_DIR = Path(
    os.environ.get("LUMINA_FLICKR_ARCHIVE_DIR", str(BASE_DIR.parent.parent / "organized"))
)
DEFAULT_FLICKR_CATALOG = DEFAULT_FLICKR_ORGANIZED_DIR / "catalog.json"

PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".bmp", ".tif", ".tiff"}
VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".avi", ".mkv", ".wmv", ".webm", ".mp"}
SUPPORTED_MEDIA_EXTENSIONS = PHOTO_EXTENSIONS | VIDEO_EXTENSIONS

GOOGLE_PICKER_SCOPE = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly"
GOOGLE_REDIRECT_URI = os.environ.get("LUMINA_GOOGLE_REDIRECT_URI", "http://127.0.0.1:8000/api/google/callback")
FRONTEND_ORIGIN = os.environ.get("LUMINA_FRONTEND_ORIGIN", "http://127.0.0.1:5173")


def ensure_data_dirs() -> None:
    for d in (DATA_DIR, THUMB_DIR, PREVIEW_DIR, FACES_DIR, PICKER_DIR, EXPORTS_DIR):
        d.mkdir(parents=True, exist_ok=True)
