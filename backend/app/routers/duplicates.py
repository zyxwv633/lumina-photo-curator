from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from ..db import db_session
from ..jobs import utc_now_iso
from ..models import DuplicateResolveRequest
from .photos import _enrich_photos

router = APIRouter(prefix="/api/duplicates", tags=["duplicates"])


@router.get("")
def list_duplicate_groups(include_resolved: bool = Query(default=False)):
    with db_session() as conn:
        where = "" if include_resolved else "WHERE resolved = 0"
        groups = conn.execute(
            f"SELECT * FROM duplicate_groups {where} ORDER BY photo_count DESC, created_at DESC"
        ).fetchall()

        out = []
        for g in groups:
            rows = conn.execute(
                """
                SELECT p.*, s.name AS source_name, s.type AS source_type
                FROM photos p
                JOIN sources s ON s.id = p.source_id
                WHERE p.dup_group_id = ?
                ORDER BY p.is_dup_best DESC, COALESCE(p.curator_score, 0) DESC, COALESCE(p.sharpness_score, 0) DESC
                """,
                (g["id"],),
            ).fetchall()
            if len(rows) < 2:
                continue
            out.append({
                "id": g["id"],
                "reason": g["reason"],
                "recommended_photo_id": g["recommended_photo_id"],
                "photo_count": len(rows),
                "resolved": bool(g["resolved"]),
                "photos": _enrich_photos(conn, rows),
            })
    return {"total": len(out), "groups": out}


@router.post("/{group_id}/resolve")
def resolve_duplicate_group(group_id: str, payload: DuplicateResolveRequest):
    now = utc_now_iso()
    with db_session(write=True) as conn:
        group = conn.execute("SELECT * FROM duplicate_groups WHERE id = ?", (group_id,)).fetchone()
        if not group:
            raise HTTPException(status_code=404, detail="Duplicate group not found")

        conn.execute(
            "UPDATE photos SET flag = 'pick', rating = MAX(rating, 3), is_dup_best = 1, updated_at = ? WHERE id = ?",
            (now, payload.keep_photo_id),
        )
        if payload.reject_others:
            conn.execute(
                """
                UPDATE photos
                SET flag = 'reject', is_dup_best = 0, updated_at = ?
                WHERE dup_group_id = ? AND id != ?
                """,
                (now, group_id, payload.keep_photo_id),
            )
        conn.execute(
            "UPDATE duplicate_groups SET recommended_photo_id = ?, resolved = 1 WHERE id = ?",
            (payload.keep_photo_id, group_id),
        )
    return {"resolved": True, "group_id": group_id, "keep_photo_id": payload.keep_photo_id}


@router.post("/auto-resolve-all")
def auto_resolve_all():
    now = utc_now_iso()
    resolved_count = 0
    with db_session(write=True) as conn:
        groups = conn.execute(
            "SELECT id, recommended_photo_id FROM duplicate_groups WHERE resolved = 0"
        ).fetchall()
        for g in groups:
            best = g["recommended_photo_id"]
            if not best:
                continue
            conn.execute(
                "UPDATE photos SET flag = 'pick', rating = MAX(rating, 3), updated_at = ? WHERE id = ?",
                (now, best),
            )
            conn.execute(
                "UPDATE photos SET flag = 'reject', updated_at = ? WHERE dup_group_id = ? AND id != ?",
                (now, g["id"], best),
            )
            conn.execute("UPDATE duplicate_groups SET resolved = 1 WHERE id = ?", (g["id"],))
            resolved_count += 1
    return {"resolved_groups": resolved_count}
