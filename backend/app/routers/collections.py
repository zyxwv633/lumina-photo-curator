from __future__ import annotations

import uuid

from fastapi import APIRouter, HTTPException

from ..db import db_session
from ..jobs import utc_now_iso
from ..models import (
    CollectionCreate,
    CollectionItemUpdate,
    CollectionReorder,
    CollectionUpdate,
    ExportRequest,
)
from ..services.exporter import export_collection_static_site, slugify
from .photos import _enrich_photos

router = APIRouter(prefix="/api/collections", tags=["collections"])


@router.get("")
def list_collections():
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT c.*,
                   (SELECT COUNT(*) FROM collection_items ci WHERE ci.collection_id = c.id) AS photo_count
            FROM collections c
            ORDER BY c.updated_at DESC
            """
        ).fetchall()
    return {"collections": [dict(r) for r in rows]}


@router.post("")
def create_collection(payload: CollectionCreate):
    cid = f"col_{uuid.uuid4().hex[:10]}"
    base_slug = slugify(payload.title)
    now = utc_now_iso()
    with db_session(write=True) as conn:
        slug = base_slug
        suffix = 2
        while conn.execute("SELECT 1 FROM collections WHERE slug = ?", (slug,)).fetchone():
            slug = f"{base_slug}-{suffix}"
            suffix += 1
        conn.execute(
            """
            INSERT INTO collections (id, slug, title, subtitle, description, theme, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (cid, slug, payload.title.strip(), payload.subtitle, payload.description, payload.theme, now, now),
        )
        row = conn.execute("SELECT * FROM collections WHERE id = ?", (cid,)).fetchone()
    out = dict(row)
    out["photo_count"] = 0
    return out


@router.get("/{collection_id}")
def get_collection(collection_id: str):
    with db_session() as conn:
        col = conn.execute("SELECT * FROM collections WHERE id = ?", (collection_id,)).fetchone()
        if not col:
            raise HTTPException(status_code=404, detail="Collection not found")
        rows = conn.execute(
            """
            SELECT p.*, s.name AS source_name, s.type AS source_type,
                   ci.position, ci.custom_caption, ci.focal_x, ci.focal_y
            FROM collection_items ci
            JOIN photos p ON p.id = ci.photo_id
            JOIN sources s ON s.id = p.source_id
            WHERE ci.collection_id = ?
            ORDER BY ci.position ASC
            """,
            (collection_id,),
        ).fetchall()
        enriched = _enrich_photos(conn, rows)
        for item, r in zip(enriched, rows):
            item["position"] = r["position"]
            item["custom_caption"] = r["custom_caption"] or ""
            item["focal_x"] = r["focal_x"]
            item["focal_y"] = r["focal_y"]

    res = dict(col)
    res["photo_count"] = len(enriched)
    res["photos"] = enriched
    return res


@router.patch("/{collection_id}")
def update_collection(collection_id: str, payload: CollectionUpdate):
    updates = []
    params = []
    if payload.title is not None:
        updates.append("title = ?")
        params.append(payload.title.strip())
    if payload.subtitle is not None:
        updates.append("subtitle = ?")
        params.append(payload.subtitle)
    if payload.description is not None:
        updates.append("description = ?")
        params.append(payload.description)
    if payload.cover_photo_id is not None:
        updates.append("cover_photo_id = ?")
        params.append(payload.cover_photo_id)
    if payload.theme is not None:
        updates.append("theme = ?")
        params.append(payload.theme)

    if updates:
        updates.append("updated_at = ?")
        params.append(utc_now_iso())
        params.append(collection_id)
        with db_session(write=True) as conn:
            cur = conn.execute(f"UPDATE collections SET {', '.join(updates)} WHERE id = ?", params)
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail="Collection not found")
    return get_collection(collection_id)


@router.delete("/{collection_id}")
def delete_collection(collection_id: str):
    with db_session(write=True) as conn:
        cur = conn.execute("DELETE FROM collections WHERE id = ?", (collection_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Collection not found")
    return {"deleted": True}


@router.post("/{collection_id}/photos")
def add_photos_to_collection(collection_id: str, payload: CollectionReorder):
    now = utc_now_iso()
    with db_session(write=True) as conn:
        col = conn.execute("SELECT id, cover_photo_id FROM collections WHERE id = ?", (collection_id,)).fetchone()
        if not col:
            raise HTTPException(status_code=404, detail="Collection not found")
        max_pos = conn.execute(
            "SELECT COALESCE(MAX(position), -1) FROM collection_items WHERE collection_id = ?",
            (collection_id,),
        ).fetchone()[0]
        for idx, pid in enumerate(payload.photo_ids, start=1):
            conn.execute(
                "INSERT OR IGNORE INTO collection_items (collection_id, photo_id, position) VALUES (?, ?, ?)",
                (collection_id, pid, max_pos + idx),
            )
        if not col["cover_photo_id"] and payload.photo_ids:
            conn.execute(
                "UPDATE collections SET cover_photo_id = ?, updated_at = ? WHERE id = ?",
                (payload.photo_ids[0], now, collection_id),
            )
        else:
            conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (now, collection_id))
    return get_collection(collection_id)


@router.delete("/{collection_id}/photos/{photo_id}")
def remove_photo_from_collection(collection_id: str, photo_id: str):
    with db_session(write=True) as conn:
        conn.execute(
            "DELETE FROM collection_items WHERE collection_id = ? AND photo_id = ?",
            (collection_id, photo_id),
        )
        conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (utc_now_iso(), collection_id))
    return get_collection(collection_id)


@router.patch("/{collection_id}/photos/{photo_id}")
def update_collection_item(collection_id: str, photo_id: str, payload: CollectionItemUpdate):
    updates = []
    params = []
    if payload.custom_caption is not None:
        updates.append("custom_caption = ?")
        params.append(payload.custom_caption)
    if payload.focal_x is not None:
        updates.append("focal_x = ?")
        params.append(payload.focal_x)
    if payload.focal_y is not None:
        updates.append("focal_y = ?")
        params.append(payload.focal_y)
    if updates:
        params.extend([collection_id, photo_id])
        with db_session(write=True) as conn:
            conn.execute(
                f"UPDATE collection_items SET {', '.join(updates)} WHERE collection_id = ? AND photo_id = ?",
                params,
            )
            conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (utc_now_iso(), collection_id))
    return get_collection(collection_id)


@router.put("/{collection_id}/reorder")
def reorder_collection(collection_id: str, payload: CollectionReorder):
    with db_session(write=True) as conn:
        for pos, pid in enumerate(payload.photo_ids):
            conn.execute(
                "UPDATE collection_items SET position = ? WHERE collection_id = ? AND photo_id = ?",
                (pos, collection_id, pid),
            )
        conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (utc_now_iso(), collection_id))
    return get_collection(collection_id)


@router.post("/{collection_id}/export")
def export_collection(collection_id: str, payload: ExportRequest):
    try:
        return export_collection_static_site(
            collection_id,
            theme=payload.theme,
            strip_gps=payload.strip_gps,
            include_exif_captions=payload.include_exif_captions,
            max_width=payload.max_width,
            author_name=payload.author_name,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
