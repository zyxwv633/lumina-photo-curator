from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from .config import DB_PATH, ensure_data_dirs

_write_lock = threading.RLock()

SCHEMA_SQL = """
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,            -- takeout | google_picker | flickr_archive | local_folder
    name TEXT NOT NULL,
    path TEXT,
    photo_count INTEGER NOT NULL DEFAULT 0,
    last_synced_at TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    external_id TEXT,
    file_path TEXT NOT NULL,
    filename TEXT NOT NULL,
    sha256 TEXT,
    file_size INTEGER NOT NULL DEFAULT 0,
    media_type TEXT NOT NULL DEFAULT 'photo',  -- photo | video
    mime_type TEXT,
    taken_at TEXT,
    year INTEGER,
    month INTEGER,
    width INTEGER,
    height INTEGER,
    aspect_ratio REAL,
    title TEXT DEFAULT '',
    caption TEXT DEFAULT '',
    tags_json TEXT DEFAULT '[]',
    camera_model TEXT DEFAULT '',
    lens_model TEXT DEFAULT '',
    exif_json TEXT DEFAULT '{}',
    lat REAL,
    lon REAL,
    rating INTEGER NOT NULL DEFAULT 0,          -- 0..5
    flag TEXT NOT NULL DEFAULT 'none',          -- none | pick | reject
    sharpness_score REAL,                       -- 0..100
    technical_score REAL,                       -- 0..100
    aesthetic_score REAL,                       -- 0..100
    curator_score REAL,                         -- 0..100
    is_blurry INTEGER NOT NULL DEFAULT 0,
    dhash TEXT,
    phash TEXT,
    dup_group_id TEXT,
    is_dup_best INTEGER NOT NULL DEFAULT 0,
    thumb_ready INTEGER NOT NULL DEFAULT 0,
    preview_ready INTEGER NOT NULL DEFAULT 0,
    ai_indexed INTEGER NOT NULL DEFAULT 0,
    face_indexed INTEGER NOT NULL DEFAULT 0,
    face_count INTEGER NOT NULL DEFAULT 0,
    focal_x REAL NOT NULL DEFAULT 0.5,
    focal_y REAL NOT NULL DEFAULT 0.5,
    rotation INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_file_path ON photos(file_path);
CREATE INDEX IF NOT EXISTS idx_photos_source ON photos(source_id);
CREATE INDEX IF NOT EXISTS idx_photos_sha256 ON photos(sha256);
CREATE INDEX IF NOT EXISTS idx_photos_taken_at ON photos(taken_at DESC);
CREATE INDEX IF NOT EXISTS idx_photos_year ON photos(year);
CREATE INDEX IF NOT EXISTS idx_photos_rating ON photos(rating);
CREATE INDEX IF NOT EXISTS idx_photos_flag ON photos(flag);
CREATE INDEX IF NOT EXISTS idx_photos_curator ON photos(curator_score DESC);
CREATE INDEX IF NOT EXISTS idx_photos_sharpness ON photos(sharpness_score DESC);
CREATE INDEX IF NOT EXISTS idx_photos_blurry ON photos(is_blurry);
CREATE INDEX IF NOT EXISTS idx_photos_dup_group ON photos(dup_group_id);
CREATE INDEX IF NOT EXISTS idx_photos_dhash ON photos(dhash);

CREATE TABLE IF NOT EXISTS albums (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    external_id TEXT,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    photo_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_albums_source ON albums(source_id);

CREATE TABLE IF NOT EXISTS photo_albums (
    photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    PRIMARY KEY (photo_id, album_id)
);

CREATE INDEX IF NOT EXISTS idx_photo_albums_album ON photo_albums(album_id);

CREATE TABLE IF NOT EXISTS duplicate_groups (
    id TEXT PRIMARY KEY,
    reason TEXT NOT NULL DEFAULT 'perceptual',  -- exact | perceptual | burst_clip
    recommended_photo_id TEXT,
    photo_count INTEGER NOT NULL DEFAULT 0,
    resolved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS photo_embeddings (
    photo_id TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
    model_name TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vector_f16 BLOB NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collections (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    subtitle TEXT DEFAULT '',
    description TEXT DEFAULT '',
    cover_photo_id TEXT,
    theme TEXT NOT NULL DEFAULT 'editorial-dark', -- editorial-dark | gallery-white | filmstrip
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_items (
    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    custom_caption TEXT DEFAULT '',
    focal_x REAL NOT NULL DEFAULT 0.5,
    focal_y REAL NOT NULL DEFAULT 0.5,
    PRIMARY KEY (collection_id, photo_id)
);

CREATE INDEX IF NOT EXISTS idx_collection_items_pos ON collection_items(collection_id, position);

CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    cover_face_id TEXT,
    face_count INTEGER NOT NULL DEFAULT 0,
    photo_count INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS faces (
    id TEXT PRIMARY KEY,
    photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
    bbox_x REAL NOT NULL,
    bbox_y REAL NOT NULL,
    bbox_w REAL NOT NULL,
    bbox_h REAL NOT NULL,
    det_score REAL NOT NULL DEFAULT 0.0,
    face_sharpness REAL,
    embedding_f16 BLOB NOT NULL,
    dim INTEGER NOT NULL DEFAULT 512,
    confirmed INTEGER NOT NULL DEFAULT 0,
    dismissed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_faces_photo ON faces(photo_id);
CREATE INDEX IF NOT EXISTS idx_faces_person ON faces(person_id);
CREATE INDEX IF NOT EXISTS idx_faces_person_photo ON faces(person_id, photo_id, dismissed);
CREATE INDEX IF NOT EXISTS idx_faces_photo_person ON faces(photo_id, person_id, dismissed);

CREATE TABLE IF NOT EXISTS kv_store (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    ensure_data_dirs()
    path = db_path or DB_PATH
    conn = sqlite3.connect(str(path), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def db_session(write: bool = False, db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    if write:
        with _write_lock:
            conn = get_connection(db_path)
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()
    else:
        conn = get_connection(db_path)
        try:
            yield conn
        finally:
            conn.close()


def init_db(db_path: Path | None = None) -> None:
    with db_session(write=True, db_path=db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        # Safe additive migrations for existing databases
        existing_cols = {
            r["name"] for r in conn.execute("PRAGMA table_info(photos)").fetchall()
        }
        migrations = [
            ("face_indexed", "ALTER TABLE photos ADD COLUMN face_indexed INTEGER NOT NULL DEFAULT 0"),
            ("face_count", "ALTER TABLE photos ADD COLUMN face_count INTEGER NOT NULL DEFAULT 0"),
            ("focal_x", "ALTER TABLE photos ADD COLUMN focal_x REAL NOT NULL DEFAULT 0.5"),
            ("focal_y", "ALTER TABLE photos ADD COLUMN focal_y REAL NOT NULL DEFAULT 0.5"),
            ("rotation", "ALTER TABLE photos ADD COLUMN rotation INTEGER NOT NULL DEFAULT 0"),
        ]
        for col, ddl in migrations:
            if col not in existing_cols:
                conn.execute(ddl)
