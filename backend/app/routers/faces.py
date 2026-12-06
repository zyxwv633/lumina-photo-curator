from __future__ import annotations

import uuid

from fastapi import APIRouter, HTTPException, Query

from ..db import db_session
from ..jobs import job_manager, utc_now_iso
from ..models import FaceAssignRequest, PersonMergeRequest, PersonUpdate
from ..services.faces_ai import face_ai

router = APIRouter(prefix="/api", tags=["faces"])


def _row_to_person(r) -> dict:
    return {
        "id": r["id"],
        "name": r["name"] or "",
        "cover_face_id": r["cover_face_id"],
        "cover_face_url": f"/media/face/{r['cover_face_id']}" if r["cover_face_id"] else None,
        "face_count": r["face_count"],
        "photo_count": r["photo_count"],
        "hidden": bool(r["hidden"]),
        "created_at": r["created_at"],
        "updated_at": r["updated_at"],
    }


def _row_to_face(r) -> dict:
    return {
        "id": r["id"],
        "photo_id": r["photo_id"],
        "person_id": r["person_id"],
        "person_name": r["person_name"] or "" if "person_name" in r.keys() else "",
        "bbox_x": r["bbox_x"],
        "bbox_y": r["bbox_y"],
        "bbox_w": r["bbox_w"],
        "bbox_h": r["bbox_h"],
        "det_score": r["det_score"],
        "face_sharpness": r["face_sharpness"],
        "confirmed": bool(r["confirmed"]),
        "crop_url": f"/media/face/{r['id']}",
    }


@router.get("/faces/status")
def faces_status():
    return face_ai.get_status()


@router.post("/faces/scan")
def trigger_face_scan(force: bool = Query(default=False)):
    running = job_manager.has_running("face_scan")
    if running:
        return {"job": running.to_dict(), "already_running": True}
    job = job_manager.submit(
        kind="face_scan",
        label="Face Detection & Identity Clustering",
        fn=lambda job_id: face_ai.scan_library(job_id, force=force),
    )
    return {"job": job.to_dict(), "already_running": False}


@router.post("/faces/recluster")
def trigger_recluster(distance_threshold: float = Query(default=0.54, ge=0.30, le=0.75)):
    res = face_ai.cluster_faces(distance_threshold=distance_threshold)
    return res


@router.get("/people")
def list_people(include_hidden: bool = Query(default=False)):
    where = "WHERE face_count > 0" if include_hidden else "WHERE hidden = 0 AND face_count > 0"
    with db_session() as conn:
        rows = conn.execute(
            f"""
            SELECT * FROM people
            {where}
            ORDER BY (CASE WHEN TRIM(name) != '' THEN 0 ELSE 1 END) ASC,
                     photo_count DESC,
                     name ASC
            """
        ).fetchall()
    return {"people": [_row_to_person(r) for r in rows]}


@router.patch("/people/{person_id}")
def update_person(person_id: str, payload: PersonUpdate):
    now = utc_now_iso()
    with db_session(write=True) as conn:
        existing = conn.execute("SELECT * FROM people WHERE id = ?", (person_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Person not found")

        updates = []
        params = []
        if payload.name is not None:
            clean_name = payload.name.strip()
            updates.append("name = ?")
            params.append(clean_name)
            # Naming a cluster confirms its faces so future re-scans recognize this person automatically!
            if clean_name:
                conn.execute("UPDATE faces SET confirmed = 1 WHERE person_id = ? AND dismissed = 0", (person_id,))
        if payload.cover_face_id is not None:
            updates.append("cover_face_id = ?")
            params.append(payload.cover_face_id)
        if payload.hidden is not None:
            updates.append("hidden = ?")
            params.append(1 if payload.hidden else 0)

        if updates:
            updates.append("updated_at = ?")
            params.append(now)
            params.append(person_id)
            conn.execute(f"UPDATE people SET {', '.join(updates)} WHERE id = ?", params)

        row = conn.execute("SELECT * FROM people WHERE id = ?", (person_id,)).fetchone()
    return _row_to_person(row)


@router.post("/people/merge")
def merge_people(payload: PersonMergeRequest):
    sources = [sid for sid in payload.source_person_ids if sid and sid != payload.target_person_id]
    if not sources:
        raise HTTPException(status_code=400, detail="Provide at least one source person to merge.")

    now = utc_now_iso()
    with db_session(write=True) as conn:
        target = conn.execute("SELECT * FROM people WHERE id = ?", (payload.target_person_id,)).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="Target person not found")

        ph = ",".join("?" for _ in sources)
        # If target is unnamed, adopt the first non-empty name from sources
        if not (target["name"] or "").strip():
            named_src = conn.execute(
                f"SELECT name FROM people WHERE id IN ({ph}) AND TRIM(name) != '' LIMIT 1", sources
            ).fetchone()
            if named_src:
                conn.execute("UPDATE people SET name = ? WHERE id = ?", (named_src["name"], payload.target_person_id))

        conn.execute(
            f"UPDATE faces SET person_id = ?, confirmed = 1 WHERE person_id IN ({ph})",
            [payload.target_person_id, *sources],
        )
        conn.execute("UPDATE faces SET confirmed = 1 WHERE person_id = ?", (payload.target_person_id,))
        conn.execute(f"DELETE FROM people WHERE id IN ({ph})", sources)
        face_ai._refresh_people_stats_conn(conn, now)
        row = conn.execute("SELECT * FROM people WHERE id = ?", (payload.target_person_id,)).fetchone()

    return _row_to_person(row)


@router.get("/photos/{photo_id}/faces")
def get_photo_faces(photo_id: str):
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT f.*, p.name AS person_name
            FROM faces f
            LEFT JOIN people p ON p.id = f.person_id
            WHERE f.photo_id = ? AND f.dismissed = 0
            ORDER BY f.bbox_x ASC
            """,
            (photo_id,),
        ).fetchall()
    return {"faces": [_row_to_face(r) for r in rows]}


@router.patch("/faces/{face_id}")
def assign_or_dismiss_face(face_id: str, payload: FaceAssignRequest):
    now = utc_now_iso()
    with db_session(write=True) as conn:
        face = conn.execute("SELECT * FROM faces WHERE id = ?", (face_id,)).fetchone()
        if not face:
            raise HTTPException(status_code=404, detail="Face not found")

        if payload.dismiss:
            conn.execute("UPDATE faces SET dismissed = 1, person_id = NULL WHERE id = ?", (face_id,))
            conn.execute(
                """
                UPDATE photos
                SET face_count = (SELECT COUNT(*) FROM faces WHERE photo_id = ? AND dismissed = 0)
                WHERE id = ?
                """,
                (face["photo_id"], face["photo_id"]),
            )
            face_ai._refresh_people_stats_conn(conn, now)
            return {"dismissed": True, "face_id": face_id}

        target_person_id = payload.person_id
        if payload.new_person_name and payload.new_person_name.strip():
            clean = payload.new_person_name.strip()
            existing_by_name = conn.execute(
                "SELECT id FROM people WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1", (clean,)
            ).fetchone()
            if existing_by_name:
                target_person_id = existing_by_name["id"]
            else:
                target_person_id = f"person_{uuid.uuid4().hex[:10]}"
                conn.execute(
                    """
                    INSERT INTO people (id, name, cover_face_id, face_count, photo_count, hidden, created_at, updated_at)
                    VALUES (?, ?, ?, 1, 1, 0, ?, ?)
                    """,
                    (target_person_id, clean, face_id, now, now),
                )

        if target_person_id:
            conn.execute(
                "UPDATE faces SET person_id = ?, confirmed = 1, dismissed = 0 WHERE id = ?",
                (target_person_id, face_id),
            )
        else:
            conn.execute("UPDATE faces SET person_id = NULL, confirmed = 0 WHERE id = ?", (face_id,))

        face_ai._refresh_people_stats_conn(conn, now)
        updated = conn.execute(
            """
            SELECT f.*, p.name AS person_name
            FROM faces f
            LEFT JOIN people p ON p.id = f.person_id
            WHERE f.id = ?
            """,
            (face_id,),
        ).fetchone()
    return _row_to_face(updated)
