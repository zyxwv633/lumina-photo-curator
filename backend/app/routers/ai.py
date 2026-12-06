from __future__ import annotations

from fastapi import APIRouter, Query

from ..jobs import job_manager
from ..services.dedup import detect_duplicates_and_bursts
from ..services.vision_ai import vision_ai

router = APIRouter(prefix="/api/ai", tags=["ai"])


@router.get("/status")
def ai_status():
    return vision_ai.get_device_info()


@router.post("/index")
def trigger_ai_indexing(force: bool = Query(default=False)):
    running = job_manager.has_running("ai_index")
    if running:
        return {"job": running.to_dict(), "already_running": True}
    job = job_manager.submit(
        kind="ai_index",
        label="AI Vision Indexing (OpenCLIP MPS)",
        fn=lambda job_id: vision_ai.index_library(job_id, force=force),
    )
    return {"job": job.to_dict(), "already_running": False}


@router.post("/duplicates/scan")
def trigger_duplicate_scan(
    hash_threshold: int = Query(default=8, ge=0, le=20),
    clip_threshold: float = Query(default=0.92, ge=0.75, le=0.99),
):
    running = job_manager.has_running("dup_scan")
    if running:
        return {"job": running.to_dict(), "already_running": True}
    job = job_manager.submit(
        kind="dup_scan",
        label="Scanning Near-Duplicates & Bursts",
        fn=lambda job_id: detect_duplicates_and_bursts(
            job_id=job_id,
            hash_threshold=hash_threshold,
            clip_burst_threshold=clip_threshold,
        ),
    )
    return {"job": job.to_dict(), "already_running": False}
