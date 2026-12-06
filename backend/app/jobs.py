from __future__ import annotations

import asyncio
import threading
import time
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@dataclass
class JobState:
    id: str
    kind: str
    label: str
    status: str = "queued"  # queued | running | completed | failed
    progress: float = 0.0   # 0.0 .. 1.0
    processed: int = 0
    total: int = 0
    message: str = ""
    result: dict[str, Any] = field(default_factory=dict)
    error: str | None = None
    created_at: str = field(default_factory=utc_now_iso)
    updated_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class JobManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, JobState] = {}

    def create(self, kind: str, label: str) -> JobState:
        job = JobState(id=uuid.uuid4().hex[:12], kind=kind, label=label)
        with self._lock:
            self._jobs[job.id] = job
            # Keep last 50 jobs in memory
            if len(self._jobs) > 50:
                oldest = sorted(self._jobs.values(), key=lambda j: j.created_at)[:-50]
                for old in oldest:
                    self._jobs.pop(old.id, None)
        return job

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.to_dict() if job else None

    def list_recent(self) -> list[dict[str, Any]]:
        with self._lock:
            return [j.to_dict() for j in sorted(self._jobs.values(), key=lambda x: x.created_at, reverse=True)[:20]]

    def has_running(self, kind: str) -> JobState | None:
        with self._lock:
            for j in self._jobs.values():
                if j.kind == kind and j.status in ("queued", "running"):
                    return j
        return None

    def update(
        self,
        job_id: str,
        *,
        status: str | None = None,
        progress: float | None = None,
        processed: int | None = None,
        total: int | None = None,
        message: str | None = None,
        result: dict[str, Any] | None = None,
        error: str | None = None,
    ) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return
            if status is not None:
                job.status = status
            if processed is not None:
                job.processed = processed
            if total is not None:
                job.total = total
            if progress is not None:
                job.progress = max(0.0, min(1.0, progress))
            elif job.total > 0:
                job.progress = max(0.0, min(1.0, job.processed / job.total))
            if message is not None:
                job.message = message
            if result is not None:
                job.result = result
            if error is not None:
                job.error = error
            job.updated_at = utc_now_iso()

    def submit(self, kind: str, label: str, fn: Callable[[str], dict[str, Any] | None]) -> JobState:
        job = self.create(kind, label)

        def runner() -> None:
            self.update(job.id, status="running", message="Starting...")
            try:
                res = fn(job.id) or {}
                self.update(job.id, status="completed", progress=1.0, result=res, message=res.get("message", "Done"))
            except Exception as exc:
                self.update(job.id, status="failed", error=str(exc), message=f"Failed: {exc}")

        t = threading.Thread(target=runner, daemon=True)
        t.start()
        return job

    async def stream_job(self, job_id: str):
        last_sig = None
        while True:
            state = self.get(job_id)
            if not state:
                break
            sig = (state["status"], state["processed"], state["total"], state["message"], round(state["progress"], 3))
            if sig != last_sig:
                last_sig = sig
                yield state
            if state["status"] in ("completed", "failed"):
                break
            await asyncio.sleep(0.35)


job_manager = JobManager()
