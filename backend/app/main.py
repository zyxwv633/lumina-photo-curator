from __future__ import annotations

import io
import json
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .config import EXPORTS_DIR, ensure_data_dirs
from .db import db_session, init_db
from .jobs import job_manager
from .routers import ai, collections, duplicates, faces, google_picker, photos, sources
from .services.faces_ai import face_crop_path
from .services.thumbnails import ensure_preview, ensure_thumb, open_oriented_image
from .services.vision_ai import vision_ai


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_data_dirs()
    init_db()
    # Warm in-memory embedding matrix if embeddings already exist in SQLite
    try:
        vision_ai.reload_index()
    except Exception:
        pass
    yield


app = FastAPI(title="Lumina Photo Curation & Showcase Studio", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:8000", "http://localhost:8000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(sources.router)
app.include_router(google_picker.router)
app.include_router(photos.router)
app.include_router(ai.router)
app.include_router(duplicates.router)
app.include_router(faces.router)
app.include_router(collections.router)

ensure_data_dirs()
app.mount("/exports", StaticFiles(directory=str(EXPORTS_DIR), html=True), name="exports")


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/jobs")
def list_jobs():
    return {"jobs": job_manager.list_recent()}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    state = job_manager.get(job_id)
    if not state:
        raise HTTPException(status_code=404, detail="Job not found")
    return state


@app.get("/api/jobs/{job_id}/events")
async def stream_job_events(job_id: str):
    async def event_gen():
        async for state in job_manager.stream_job(job_id):
            yield f"data: {json.dumps(state)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@app.get("/api/exports/{filename}")
def download_export_zip(filename: str):
    safe = Path(filename).name
    if not safe.endswith(".zip"):
        raise HTTPException(status_code=400, detail="Only .zip downloads are allowed")
    target = EXPORTS_DIR / safe
    if not target.exists():
        raise HTTPException(status_code=404, detail="Export archive not found")
    return FileResponse(target, media_type="application/zip", filename=safe)


def _lookup_media(photo_id: str):
    with db_session() as conn:
        row = conn.execute(
            "SELECT file_path, media_type, mime_type, rotation FROM photos WHERE id = ?", (photo_id,)
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Photo not found")
    rot = int(row["rotation"] or 0) if "rotation" in row.keys() else 0
    return Path(row["file_path"]), row["media_type"], row["mime_type"], rot


@app.get("/media/thumb/{photo_id}")
def serve_thumb(photo_id: str):
    src, mtype, _, rot = _lookup_media(photo_id)
    out = ensure_thumb(photo_id, src, media_type=mtype, rotation=rot)
    if not out or not out.exists():
        raise HTTPException(status_code=404, detail="Thumbnail unavailable")
    return FileResponse(out, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/media/preview/{photo_id}")
def serve_preview(photo_id: str):
    src, mtype, _, rot = _lookup_media(photo_id)
    out = ensure_preview(photo_id, src, media_type=mtype, rotation=rot)
    if not out or not out.exists():
        raise HTTPException(status_code=404, detail="Preview unavailable")
    return FileResponse(out, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/media/face/{face_id}")
def serve_face_crop(face_id: str):
    safe = Path(face_id).name
    out = face_crop_path(safe)
    if not out.exists():
        raise HTTPException(status_code=404, detail="Face crop unavailable")
    return FileResponse(out, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/media/original/{photo_id}")
def serve_original(photo_id: str):
    src, mtype, mime, rot = _lookup_media(photo_id)
    if not src.exists():
        raise HTTPException(status_code=404, detail="Original file missing")
    if mtype == "photo" and rot in (90, 180, 270):
        img = open_oriented_image(src, rotation=rot).convert("RGB")
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=92)
        return Response(content=buf.getvalue(), media_type="image/jpeg", headers={"Cache-Control": "public, max-age=3600"})
    return FileResponse(src, media_type=mime or "application/octet-stream")
