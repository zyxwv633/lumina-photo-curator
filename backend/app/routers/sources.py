from __future__ import annotations

import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException

from ..config import DEFAULT_FLICKR_CATALOG, DEFAULT_FLICKR_ORGANIZED_DIR
from ..db import db_session
from ..jobs import job_manager, utc_now_iso
from ..models import SourceCreate
from ..services.ingest import ingest_flickr_archive, ingest_google_takeout, ingest_local_folder

router = APIRouter(prefix="/api/sources", tags=["sources"])


@router.get("")
def list_sources():
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM sources ORDER BY created_at DESC").fetchall()
    sources = [dict(r) for r in rows]
    flickr_connected = any(
        s["type"] == "flickr_archive" and s.get("path") == str(DEFAULT_FLICKR_ORGANIZED_DIR)
        for s in sources
    )
    return {
        "sources": sources,
        "detected_flickr_archive": {
            "available": DEFAULT_FLICKR_CATALOG.exists(),
            "path": str(DEFAULT_FLICKR_ORGANIZED_DIR),
            "already_connected": flickr_connected,
        },
    }


@router.post("")
def create_and_sync_source(payload: SourceCreate):
    target = Path(payload.path).expanduser().resolve()
    if not target.exists():
        raise HTTPException(status_code=400, detail=f"Path does not exist: {target}")
    if payload.type == "flickr_archive" and not (target / "catalog.json").exists():
        raise HTTPException(status_code=400, detail=f"No catalog.json found in {target}")

    # Reuse existing source if same type & path
    with db_session() as conn:
        existing = conn.execute(
            "SELECT * FROM sources WHERE type = ? AND path = ?",
            (payload.type, str(target)),
        ).fetchone()

    if existing:
        source_id = existing["id"]
        source_name = existing["name"]
    else:
        source_id = f"src_{uuid.uuid4().hex[:10]}"
        default_names = {
            "takeout": f"Google Takeout ({target.name})",
            "flickr_archive": "Organized Flickr Archive",
            "local_folder": target.name or "Local Folder",
        }
        source_name = (payload.name or "").strip() or default_names[payload.type]
        with db_session(write=True) as conn:
            conn.execute(
                """
                INSERT INTO sources (id, type, name, path, photo_count, created_at)
                VALUES (?, ?, ?, ?, 0, ?)
                """,
                (source_id, payload.type, source_name, str(target), utc_now_iso()),
            )

    job = _launch_sync_job(source_id, payload.type, source_name, str(target))
    return {"source_id": source_id, "name": source_name, "job": job.to_dict()}


@router.post("/{source_id}/sync")
def sync_source(source_id: str):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found")
    if row["type"] == "google_picker":
        raise HTTPException(status_code=400, detail="Use the Google Photos Picker button to import new batches.")
    job = _launch_sync_job(row["id"], row["type"], row["name"], row["path"])
    return {"job": job.to_dict()}


@router.delete("/{source_id}")
def delete_source(source_id: str):
    with db_session(write=True) as conn:
        cur = conn.execute("DELETE FROM sources WHERE id = ?", (source_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Source not found")
    return {"deleted": True, "source_id": source_id}


def _launch_sync_job(source_id: str, stype: str, name: str, path: str):
    def run(job_id: str):
        if stype == "flickr_archive":
            return ingest_flickr_archive(job_id, source_id, path)
        if stype == "takeout":
            return ingest_google_takeout(job_id, source_id, path)
        return ingest_local_folder(job_id, source_id, path)

    return job_manager.submit(kind=f"ingest:{source_id}", label=f"Importing {name}", fn=run)
