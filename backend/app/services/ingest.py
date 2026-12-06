from __future__ import annotations

import hashlib
import json
import mimetypes
import os
import re
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import ExifTags, Image

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except Exception:
    pass

from ..config import DATA_DIR, PHOTO_EXTENSIONS, SUPPORTED_MEDIA_EXTENSIONS, VIDEO_EXTENSIONS
from ..db import db_session
from ..jobs import job_manager, utc_now_iso
from .quality import compute_initial_curator_score, compute_quality_and_hashes
from .thumbnails import generate_thumbnails

EXIF_TAGS = {v: k for k, v in ExifTags.TAGS.items()}
GPS_TAGS = ExifTags.GPSTAGS


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 18), b""):
            h.update(chunk)
    return h.hexdigest()


def _dms_to_deg(values: Any, ref: str) -> float | None:
    try:
        d, m, s = [float(x) for x in values]
        deg = d + m / 60.0 + s / 3600.0
        if ref in ("S", "W"):
            deg = -deg
        return round(deg, 6)
    except Exception:
        return None


def extract_exif(path: Path) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if path.suffix.lower() not in PHOTO_EXTENSIONS:
        return out
    try:
        with Image.open(path) as img:
            exif = img.getexif()
            if not exif:
                return out
            raw: dict[str, Any] = {}
            for tag_id, val in exif.items():
                name = ExifTags.TAGS.get(tag_id, str(tag_id))
                if isinstance(val, (str, int, float)):
                    raw[name] = val
                elif hasattr(val, "numerator") and hasattr(val, "denominator") and val.denominator:
                    raw[name] = round(float(val.numerator) / float(val.denominator), 4)

            # Sub-IFD EXIF (Exposure, ISO, FNumber, FocalLength, DateTimeOriginal, LensModel)
            try:
                exif_ifd = exif.get_ifd(0x8769)
                for tag_id, val in exif_ifd.items():
                    name = ExifTags.TAGS.get(tag_id, str(tag_id))
                    if isinstance(val, (str, int, float)):
                        raw[name] = val
                    elif hasattr(val, "numerator") and hasattr(val, "denominator") and val.denominator:
                        raw[name] = round(float(val.numerator) / float(val.denominator), 4)
            except Exception:
                pass

            # GPS IFD
            try:
                gps_ifd = exif.get_ifd(0x8825)
                if gps_ifd:
                    gps = {GPS_TAGS.get(k, k): v for k, v in gps_ifd.items()}
                    if "GPSLatitude" in gps and "GPSLatitudeRef" in gps:
                        out["lat"] = _dms_to_deg(gps["GPSLatitude"], str(gps["GPSLatitudeRef"]))
                    if "GPSLongitude" in gps and "GPSLongitudeRef" in gps:
                        out["lon"] = _dms_to_deg(gps["GPSLongitude"], str(gps["GPSLongitudeRef"]))
            except Exception:
                pass

            dt_raw = raw.get("DateTimeOriginal") or raw.get("DateTimeDigitized") or raw.get("DateTime")
            if isinstance(dt_raw, str):
                m = re.match(r"(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})", dt_raw.strip())
                if m:
                    out["taken_at"] = f"{m.group(1)}-{m.group(2)}-{m.group(3)}T{m.group(4)}:{m.group(5)}:{m.group(6)}"

            make = str(raw.get("Make", "")).strip()
            model = str(raw.get("Model", "")).strip()
            if model and make and not model.lower().startswith(make.lower()):
                out["camera_model"] = f"{make} {model}".strip()
            else:
                out["camera_model"] = model or make

            out["lens_model"] = str(raw.get("LensModel", "")).strip()
            keep_keys = [
                "FNumber", "ExposureTime", "ISOSpeedRatings", "PhotographicSensitivity",
                "FocalLength", "FocalLengthIn35mmFilm", "Flash", "WhiteBalance", "Software",
            ]
            out["exif"] = {k: raw[k] for k in keep_keys if k in raw}
    except Exception:
        pass
    return out


def find_takeout_sidecar(media_path: Path) -> Path | None:
    """
    Resolves Google Takeout JSON sidecar quirks:
    1. Classic: IMG_1234.JPG.json
    2. 2024-2026 format: IMG_1234.JPG.supplemental-metadata.json (or truncated .suppl*.json)
    3. Numbered duplicates: IMG_1234(1).JPG -> IMG_1234.JPG(1).json / IMG_1234.JPG.supplemental-metadata(1).json
    4. 46-char Google Takeout truncation of filename+ext before .json
    """
    parent = media_path.parent
    name = media_path.name
    stem = media_path.stem
    suffix = media_path.suffix

    candidates = [
        parent / f"{name}.supplemental-metadata.json",
        parent / f"{name}.supplemental-metadat.json",
        parent / f"{name}.supplemental-metada.json",
        parent / f"{name}.json",
        parent / f"{stem}.json",
    ]

    # For companion Live Photo / Pixel Motion Photo clips (.MP4 / .MOV / .MP),
    # Google Takeout attaches the JSON sidecar to the sibling .jpg / .HEIC still image!
    if suffix.lower() in (".mp4", ".mov", ".mp"):
        for img_ext in (".jpg", ".JPG", ".jpeg", ".JPEG", ".HEIC", ".heic", ".png", ".PNG"):
            candidates.extend([
                parent / f"{stem}{img_ext}.supplemental-metadata.json",
                parent / f"{stem}{img_ext}.supplemental-metadat.json",
                parent / f"{stem}{img_ext}.json",
            ])

    # Handle numbered duplicates like "IMG_1234(1).jpg" -> "IMG_1234.jpg(1).json"
    dup_match = re.match(r"^(.*?)(\(\d+\))$", stem)
    if dup_match:
        base_stem, num = dup_match.group(1), dup_match.group(2)
        orig_name = f"{base_stem}{suffix}"
        candidates.extend([
            parent / f"{orig_name}.supplemental-metadata{num}.json",
            parent / f"{orig_name}{num}.json",
            parent / f"{orig_name}.suppl{num}.json",
        ])

    # Handle 46-char Takeout truncation
    if len(name) > 46:
        trunc = name[:46]
        candidates.extend([
            parent / f"{trunc}.json",
            parent / f"{trunc}.supplemental-metadata.json",
        ])

    for cand in candidates:
        if cand.exists() and cand.is_file():
            return cand

    # Last-resort prefix scan in parent for truncated supplemental-metadata names
    prefix = name[:40]
    try:
        for entry in parent.iterdir():
            if entry.suffix.lower() == ".json" and entry.name.startswith(prefix):
                return entry
    except OSError:
        pass
    return None


def parse_takeout_sidecar(sidecar_path: Path) -> dict[str, Any]:
    out: dict[str, Any] = {}
    try:
        data = json.loads(sidecar_path.read_text(encoding="utf-8", errors="ignore"))
    except Exception:
        return out

    # Taken time (preferred) or creation time
    ts_str = (data.get("photoTakenTime") or {}).get("timestamp") or (data.get("creationTime") or {}).get("timestamp")
    if ts_str:
        try:
            dt = datetime.fromtimestamp(int(ts_str), tz=timezone.utc)
            out["taken_at"] = dt.strftime("%Y-%m-%dT%H:%M:%S")
        except Exception:
            pass

    desc = (data.get("description") or "").strip()
    if desc:
        out["caption"] = desc

    title = (data.get("title") or "").strip()
    if title:
        out["title"] = title

    geo = data.get("geoDataExif") or data.get("geoData") or {}
    lat = geo.get("latitude")
    lon = geo.get("longitude")
    if isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and not (lat == 0.0 and lon == 0.0):
        out["lat"] = round(float(lat), 6)
        out["lon"] = round(float(lon), 6)

    if data.get("favorited"):
        out["favorited"] = True

    people = [p.get("name") for p in (data.get("people") or []) if isinstance(p, dict) and p.get("name")]
    if people:
        out["tags"] = people

    return out


def _parse_date_from_filename(filename: str) -> str | None:
    m = re.search(r"(?:PXL|MVIMG|IMG|VID|Screenshot)[_-](\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})", filename, re.IGNORECASE)
    if m:
        yr, mo, dy, hh, mm, ss = m.groups()
        if 1990 <= int(yr) <= 2030 and 1 <= int(mo) <= 12 and 1 <= int(dy) <= 31:
            return f"{yr}-{mo}-{dy}T{hh}:{mm}:{ss}"
    m2 = re.search(r"(19\d{2}|20[0-2]\d)-(\d{2})-(\d{2})", filename)
    if m2:
        yr, mo, dy = m2.groups()
        if 1 <= int(mo) <= 12 and 1 <= int(dy) <= 31:
            return f"{yr}-{mo}-{dy}T12:00:00"
    return None


def _parse_year_month(taken_at: str | None) -> tuple[int | None, int | None]:
    if not taken_at:
        return None, None
    m = re.match(r"(\d{4})-(\d{2})", taken_at)
    if m:
        return int(m.group(1)), int(m.group(2))
    return None, None


def _process_single_media(item: dict[str, Any]) -> dict[str, Any] | None:
    """
    Worker function executed in ThreadPoolExecutor:
    hashes file, extracts EXIF, generates thumbnail, computes Tier 1 sharpness/technical/hashes.
    """
    file_path = Path(item["file_path"])
    if not file_path.exists():
        return None

    ext = file_path.suffix.lower()
    media_type = "video" if ext in VIDEO_EXTENSIONS else "photo"
    mime_type = mimetypes.guess_type(str(file_path))[0] or (
        "video/mp4" if media_type == "video" else "image/jpeg"
    )
    stat = file_path.stat()
    sha = sha256_file(file_path)

    photo_id = item.get("photo_id") or hashlib.sha1(str(file_path).encode("utf-8")).hexdigest()[:16]
    orig_w, orig_h, thumb_img = generate_thumbnails(photo_id, file_path, media_type=media_type, make_preview=False)

    sharpness = technical = curator = None
    is_blurry = False
    dhash = phash = None
    if thumb_img is not None:
        qm = compute_quality_and_hashes(thumb_img)
        sharpness = qm.sharpness_score
        technical = qm.technical_score
        curator = compute_initial_curator_score(sharpness, technical)
        is_blurry = qm.is_blurry
        dhash = qm.dhash
        phash = qm.phash

    exif_info = extract_exif(file_path) if media_type == "photo" else {}

    taken_at = item.get("taken_at") or exif_info.get("taken_at") or _parse_date_from_filename(file_path.name)
    if not taken_at:
        taken_at = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")

    year, month = _parse_year_month(taken_at)
    aspect_ratio = round(orig_w / orig_h, 4) if (orig_w and orig_h and orig_h > 0) else 1.3333

    lat = item.get("lat") if item.get("lat") is not None else exif_info.get("lat")
    lon = item.get("lon") if item.get("lon") is not None else exif_info.get("lon")

    return {
        "id": photo_id,
        "source_id": item["source_id"],
        "external_id": item.get("external_id"),
        "file_path": str(file_path.resolve()),
        "filename": file_path.name,
        "sha256": sha,
        "file_size": stat.st_size,
        "media_type": media_type,
        "mime_type": mime_type,
        "taken_at": taken_at,
        "year": year,
        "month": month,
        "width": orig_w,
        "height": orig_h,
        "aspect_ratio": aspect_ratio,
        "title": item.get("title") or file_path.stem,
        "caption": item.get("caption") or "",
        "tags_json": json.dumps(item.get("tags") or []),
        "camera_model": exif_info.get("camera_model", ""),
        "lens_model": exif_info.get("lens_model", ""),
        "exif_json": json.dumps(exif_info.get("exif") or {}),
        "lat": lat,
        "lon": lon,
        "rating": item.get("rating", 0),
        "flag": item.get("flag", "none"),
        "sharpness_score": sharpness,
        "technical_score": technical,
        "curator_score": curator,
        "is_blurry": 1 if is_blurry else 0,
        "dhash": dhash,
        "phash": phash,
        "thumb_ready": 1 if thumb_img is not None else 0,
        "album_ids": item.get("album_ids") or [],
    }


def _upsert_photos_batch(records: list[dict[str, Any]], dedup_by_sha: bool = False) -> tuple[int, int]:
    now = utc_now_iso()
    inserted = 0
    updated = 0
    with db_session(write=True) as conn:
        for rec in records:
            existing = conn.execute(
                "SELECT id, rating, flag, aesthetic_score FROM photos WHERE file_path = ?",
                (rec["file_path"],),
            ).fetchone()
            if not existing and dedup_by_sha and rec.get("sha256"):
                # Deduplicate Google Takeout copies across "Photos from YYYY" and shared album folders,
                # merging albums & favorited flags onto the canonical record.
                existing = conn.execute(
                    "SELECT id, rating, flag, aesthetic_score FROM photos WHERE source_id = ? AND sha256 = ? LIMIT 1",
                    (rec["source_id"], rec["sha256"]),
                ).fetchone()
                if existing:
                    pid = existing["id"]
                    if rec.get("flag") == "pick" and existing["flag"] == "none":
                        conn.execute(
                            "UPDATE photos SET flag = 'pick', rating = MAX(rating, ?), updated_at = ? WHERE id = ?",
                            (rec.get("rating", 4), now, pid),
                        )
                    for album_id in rec.get("album_ids") or []:
                        conn.execute(
                            "INSERT OR IGNORE INTO photo_albums (photo_id, album_id) VALUES (?, ?)",
                            (pid, album_id),
                        )
                    updated += 1
                    continue
            if existing:
                pid = existing["id"]
                aesthetic = existing["aesthetic_score"]
                curator = compute_initial_curator_score(
                    rec["sharpness_score"] or 50.0,
                    rec["technical_score"] or 50.0,
                    aesthetic,
                ) if rec["sharpness_score"] is not None else rec["curator_score"]
                conn.execute(
                    """
                    UPDATE photos SET
                        sha256 = ?, file_size = ?, taken_at = ?, year = ?, month = ?,
                        width = COALESCE(?, width), height = COALESCE(?, height),
                        aspect_ratio = COALESCE(?, aspect_ratio),
                        camera_model = COALESCE(NULLIF(?, ''), camera_model),
                        lens_model = COALESCE(NULLIF(?, ''), lens_model),
                        exif_json = ?, lat = COALESCE(?, lat), lon = COALESCE(?, lon),
                        sharpness_score = COALESCE(?, sharpness_score),
                        technical_score = COALESCE(?, technical_score),
                        curator_score = COALESCE(?, curator_score),
                        is_blurry = ?, dhash = COALESCE(?, dhash), phash = COALESCE(?, phash),
                        thumb_ready = MAX(thumb_ready, ?), updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        rec["sha256"], rec["file_size"], rec["taken_at"], rec["year"], rec["month"],
                        rec["width"], rec["height"], rec["aspect_ratio"],
                        rec["camera_model"], rec["lens_model"], rec["exif_json"],
                        rec["lat"], rec["lon"],
                        rec["sharpness_score"], rec["technical_score"], curator,
                        rec["is_blurry"], rec["dhash"], rec["phash"],
                        rec["thumb_ready"], now, pid,
                    ),
                )
                updated += 1
            else:
                pid = rec["id"]
                conn.execute(
                    """
                    INSERT INTO photos (
                        id, source_id, external_id, file_path, filename, sha256, file_size,
                        media_type, mime_type, taken_at, year, month, width, height, aspect_ratio,
                        title, caption, tags_json, camera_model, lens_model, exif_json,
                        lat, lon, rating, flag, sharpness_score, technical_score, curator_score,
                        is_blurry, dhash, phash, thumb_ready, preview_ready, ai_indexed,
                        created_at, updated_at
                    ) VALUES (
                        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?
                    )
                    """,
                    (
                        pid, rec["source_id"], rec["external_id"], rec["file_path"], rec["filename"],
                        rec["sha256"], rec["file_size"], rec["media_type"], rec["mime_type"],
                        rec["taken_at"], rec["year"], rec["month"], rec["width"], rec["height"],
                        rec["aspect_ratio"], rec["title"], rec["caption"], rec["tags_json"],
                        rec["camera_model"], rec["lens_model"], rec["exif_json"],
                        rec["lat"], rec["lon"], rec["rating"], rec["flag"],
                        rec["sharpness_score"], rec["technical_score"], rec["curator_score"],
                        rec["is_blurry"], rec["dhash"], rec["phash"], rec["thumb_ready"],
                        now, now,
                    ),
                )
                inserted += 1

            for album_id in rec.get("album_ids") or []:
                conn.execute(
                    "INSERT OR IGNORE INTO photo_albums (photo_id, album_id) VALUES (?, ?)",
                    (pid, album_id),
                )
    return inserted, updated


def _refresh_counts(source_id: str) -> int:
    now = utc_now_iso()
    with db_session(write=True) as conn:
        cnt = conn.execute("SELECT COUNT(*) FROM photos WHERE source_id = ?", (source_id,)).fetchone()[0]
        conn.execute(
            "UPDATE sources SET photo_count = ?, last_synced_at = ? WHERE id = ?",
            (cnt, now, source_id),
        )
        conn.execute(
            """
            UPDATE albums SET photo_count = (
                SELECT COUNT(*) FROM photo_albums WHERE photo_albums.album_id = albums.id
            ) WHERE source_id = ?
            """,
            (source_id,),
        )
    return cnt


def _ensure_album(source_id: str, external_id: str, title: str, description: str = "") -> str:
    album_id = hashlib.sha1(f"{source_id}:{external_id}".encode("utf-8")).hexdigest()[:14]
    now = utc_now_iso()
    with db_session(write=True) as conn:
        conn.execute(
            """
            INSERT INTO albums (id, source_id, external_id, title, description, photo_count, created_at)
            VALUES (?, ?, ?, ?, ?, 0, ?)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description
            """,
            (album_id, source_id, external_id, title, description, now),
        )
    return album_id


def _run_parallel_ingest(
    job_id: str,
    source_id: str,
    work_items: list[dict[str, Any]],
    dedup_by_sha: bool = False,
) -> dict[str, Any]:
    total = len(work_items)
    job_manager.update(job_id, total=total, processed=0, message=f"Processing {total} media items...")
    if total == 0:
        cnt = _refresh_counts(source_id)
        return {"inserted": 0, "updated": 0, "total_in_source": cnt, "message": "No media files found."}

    inserted_total = 0
    updated_total = 0
    processed = 0
    batch: list[dict[str, Any]] = []
    max_workers = min(12, (os.cpu_count() or 6))

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = [pool.submit(_process_single_media, it) for it in work_items]
        for fut in as_completed(futures):
            processed += 1
            res = fut.result()
            if res is not None:
                batch.append(res)
            if len(batch) >= 120:
                ins, upd = _upsert_photos_batch(batch, dedup_by_sha=dedup_by_sha)
                inserted_total += ins
                updated_total += upd
                batch.clear()
                job_manager.update(
                    job_id,
                    processed=processed,
                    total=total,
                    message=f"Indexed {processed}/{total} items ({inserted_total} new)...",
                )

    if batch:
        ins, upd = _upsert_photos_batch(batch, dedup_by_sha=dedup_by_sha)
        inserted_total += ins
        updated_total += upd

    total_in_source = _refresh_counts(source_id)
    job_manager.update(job_id, processed=total, total=total)
    return {
        "inserted": inserted_total,
        "updated": updated_total,
        "total_in_source": total_in_source,
        "message": f"Imported {inserted_total} new ({updated_total} updated) — {total_in_source} total.",
    }


def ingest_flickr_archive(job_id: str, source_id: str, folder_path: str) -> dict[str, Any]:
    root = Path(folder_path).expanduser().resolve()
    catalog_path = root / "catalog.json"
    if not catalog_path.exists():
        raise FileNotFoundError(f"catalog.json not found in {root}")

    job_manager.update(job_id, message="Reading Flickr catalog.json...")
    data = json.loads(catalog_path.read_text(encoding="utf-8"))

    # Create albums
    ext_to_album_id: dict[str, str] = {}
    for alb in data.get("albums") or []:
        ext_id = str(alb.get("id") or alb.get("title"))
        aid = _ensure_album(
            source_id,
            ext_id,
            alb.get("title") or "Untitled Album",
            alb.get("description") or "",
        )
        ext_to_album_id[ext_id] = aid

    work_items: list[dict[str, Any]] = []
    for item in data.get("items") or []:
        rel = item.get("organized_path")
        if not rel:
            continue
        full_path = root / rel
        if not full_path.exists():
            continue

        dt_raw = item.get("effective_date") or item.get("original_date_taken")
        taken_at = dt_raw.replace(" ", "T") if isinstance(dt_raw, str) and len(dt_raw) >= 10 else None

        geo = item.get("geo")
        lat = lon = None
        if isinstance(geo, dict):
            try:
                lat_v = float(geo.get("latitude", 0))
                lon_v = float(geo.get("longitude", 0))
                if lat_v != 0 or lon_v != 0:
                    lat, lon = round(lat_v, 6), round(lon_v, 6)
            except Exception:
                pass

        aids = [ext_to_album_id[str(a)] for a in (item.get("album_ids") or []) if str(a) in ext_to_album_id]
        work_items.append({
            "source_id": source_id,
            "external_id": str(item.get("id") or ""),
            "file_path": str(full_path),
            "taken_at": taken_at,
            "title": item.get("title") or full_path.stem,
            "caption": item.get("description") or "",
            "tags": item.get("tags") or [],
            "lat": lat,
            "lon": lon,
            "album_ids": aids,
        })

    # Sort so "Photos from YYYY" folders are ingested before shared album duplicates,
    # keeping canonical paths clean while merging album memberships via SHA-256 dedup.
    work_items.sort(key=lambda w: (0 if "/Photos from " in w["file_path"] else 1, w["file_path"]))
    return _run_parallel_ingest(job_id, source_id, work_items, dedup_by_sha=True)


def ingest_google_takeout(job_id: str, source_id: str, target_path: str) -> dict[str, Any]:
    root = Path(target_path).expanduser().resolve()
    if not root.exists():
        raise FileNotFoundError(f"Path not found: {root}")

    # Support pointing directly at a .zip Takeout archive
    if root.is_file() and root.suffix.lower() == ".zip":
        extract_dir = DATA_DIR / "takeout_extracted" / f"{root.stem}_{source_id[:6]}"
        extract_dir.mkdir(parents=True, exist_ok=True)
        job_manager.update(job_id, message=f"Extracting {root.name}...")
        with zipfile.ZipFile(root, "r") as zf:
            zf.extractall(extract_dir)
        root = extract_dir

    job_manager.update(job_id, message="Scanning Google Takeout folders & JSON sidecars...")
    album_cache: dict[str, str] = {}
    work_items: list[dict[str, Any]] = []

    for dirpath, dirnames, filenames in os.walk(root):
        # Skip macOS metadata, hidden folders, and Google Takeout Failed Videos / Trash
        dirnames[:] = [
            d for d in dirnames
            if not d.startswith(".") and d.lower() not in ("__macosx", "failed videos", "trash")
        ]
        cur_dir = Path(dirpath)
        folder_name = cur_dir.name

        # Treat named album folders (anything other than generic "Photos from YYYY" / "Google Photos" / "Takeout") as albums
        is_album_folder = (
            cur_dir != root
            and folder_name.lower() not in ("takeout", "google photos", "archive", "trash")
            and not re.match(r"^photos from \d{4}$", folder_name, re.IGNORECASE)
        )
        album_id: str | None = None
        if is_album_folder:
            if folder_name not in album_cache:
                album_cache[folder_name] = _ensure_album(source_id, folder_name, folder_name)
            album_id = album_cache[folder_name]

        for fname in filenames:
            if fname.startswith("."):
                continue
            fpath = cur_dir / fname
            if fpath.suffix.lower() not in SUPPORTED_MEDIA_EXTENSIONS:
                continue
            # Skip Pixel Motion Photo .MP micro-video clips when their still .MP.jpg photo is present
            if fpath.suffix.lower() == ".mp" and (
                (cur_dir / f"{fname}.jpg").exists() or (cur_dir / f"{fname}.JPG").exists()
            ):
                continue

            sidecar = find_takeout_sidecar(fpath)
            meta = parse_takeout_sidecar(sidecar) if sidecar else {}

            work_items.append({
                "source_id": source_id,
                "external_id": fpath.name,
                "file_path": str(fpath),
                "taken_at": meta.get("taken_at"),
                "title": meta.get("title") or fpath.stem,
                "caption": meta.get("caption") or "",
                "tags": meta.get("tags") or [],
                "lat": meta.get("lat"),
                "lon": meta.get("lon"),
                "rating": 4 if meta.get("favorited") else 0,
                "flag": "pick" if meta.get("favorited") else "none",
                "album_ids": [album_id] if album_id else [],
            })

    # Sort so "Photos from YYYY" folders are ingested before shared album duplicates,
    # keeping canonical paths clean while merging album memberships via SHA-256 dedup.
    work_items.sort(key=lambda w: (0 if "/Photos from " in w["file_path"] else 1, w["file_path"]))
    return _run_parallel_ingest(job_id, source_id, work_items, dedup_by_sha=True)


def ingest_local_folder(job_id: str, source_id: str, folder_path: str) -> dict[str, Any]:
    root = Path(folder_path).expanduser().resolve()
    if not root.exists() or not root.is_dir():
        raise FileNotFoundError(f"Folder not found: {root}")

    job_manager.update(job_id, message=f"Scanning {root.name}...")
    album_cache: dict[str, str] = {}
    work_items: list[dict[str, Any]] = []

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if not d.startswith(".") and d not in ("_duplicates", "__MACOSX")]
        cur_dir = Path(dirpath)
        album_id: str | None = None
        if cur_dir != root:
            rel_name = str(cur_dir.relative_to(root))
            if rel_name not in album_cache:
                album_cache[rel_name] = _ensure_album(source_id, rel_name, cur_dir.name)
            album_id = album_cache[rel_name]

        for fname in filenames:
            if fname.startswith("."):
                continue
            fpath = cur_dir / fname
            if fpath.suffix.lower() not in SUPPORTED_MEDIA_EXTENSIONS:
                continue
            # Skip Pixel Motion Photo .MP micro-video clips when their still .MP.jpg photo is present
            if fpath.suffix.lower() == ".mp" and (
                (cur_dir / f"{fname}.jpg").exists() or (cur_dir / f"{fname}.JPG").exists()
            ):
                continue
            work_items.append({
                "source_id": source_id,
                "file_path": str(fpath),
                "album_ids": [album_id] if album_id else [],
            })

    # Sort so "Photos from YYYY" folders are ingested before shared album duplicates,
    # keeping canonical paths clean while merging album memberships via SHA-256 dedup.
    work_items.sort(key=lambda w: (0 if "/Photos from " in w["file_path"] else 1, w["file_path"]))
    return _run_parallel_ingest(job_id, source_id, work_items, dedup_by_sha=True)


def ingest_picker_downloads(job_id: str, source_id: str, items: list[dict[str, Any]]) -> dict[str, Any]:
    return _run_parallel_ingest(job_id, source_id, items)
