from __future__ import annotations

import json
import math
import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query

from ..db import db_session
from ..jobs import utc_now_iso
from ..models import PhotoBatchUpdate, PhotoRotateRequest, PhotoUpdate
from ..services.thumbnails import generate_thumbnails
from ..services.vision_ai import vision_ai

router = APIRouter(prefix="/api", tags=["photos"])


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def _bbox_for_radius(lat: float, lon: float, radius_km: float) -> tuple[float, float, float, float]:
    dlat = radius_km / 111.045
    cos_lat = max(0.01, math.cos(math.radians(lat)))
    dlon = min(180.0, radius_km / (111.045 * cos_lat))
    return (max(-90.0, lat - dlat), min(90.0, lat + dlat), lon - dlon, lon + dlon)


def _row_to_photo(
    row: Any,
    *,
    dup_counts: dict[str, int] | None = None,
    col_map: dict[str, list[str]] | None = None,
    album_map: dict[str, list[str]] | None = None,
    sim_map: dict[str, float] | None = None,
    dist_map: dict[str, float] | None = None,
) -> dict[str, Any]:
    pid = row["id"]
    dgid = row["dup_group_id"]
    rot = int(row["rotation"] or 0) if "rotation" in row.keys() else 0
    rot_qs = f"?r={rot}" if rot else ""
    return {
        "id": pid,
        "source_id": row["source_id"],
        "source_name": row["source_name"] if "source_name" in row.keys() else None,
        "source_type": row["source_type"] if "source_type" in row.keys() else None,
        "filename": row["filename"],
        "file_path": row["file_path"],
        "file_size": row["file_size"],
        "media_type": row["media_type"],
        "mime_type": row["mime_type"],
        "taken_at": row["taken_at"],
        "year": row["year"],
        "month": row["month"],
        "width": row["width"],
        "height": row["height"],
        "aspect_ratio": row["aspect_ratio"] or 1.3333,
        "title": row["title"] or "",
        "caption": row["caption"] or "",
        "tags": json.loads(row["tags_json"] or "[]"),
        "camera_model": row["camera_model"] or "",
        "lens_model": row["lens_model"] or "",
        "exif": json.loads(row["exif_json"] or "{}"),
        "lat": row["lat"],
        "lon": row["lon"],
        "rating": row["rating"],
        "flag": row["flag"],
        "sharpness_score": row["sharpness_score"],
        "technical_score": row["technical_score"],
        "aesthetic_score": row["aesthetic_score"],
        "curator_score": row["curator_score"],
        "is_blurry": bool(row["is_blurry"]),
        "dup_group_id": dgid,
        "dup_group_size": (dup_counts or {}).get(dgid, 0) if dgid else 0,
        "is_dup_best": bool(row["is_dup_best"]),
        "ai_indexed": bool(row["ai_indexed"]),
        "face_count": row["face_count"] if "face_count" in row.keys() else 0,
        "focal_x": row["focal_x"] if "focal_x" in row.keys() and row["focal_x"] is not None else 0.5,
        "focal_y": row["focal_y"] if "focal_y" in row.keys() and row["focal_y"] is not None else 0.5,
        "rotation": rot,
        "thumb_url": f"/media/thumb/{pid}{rot_qs}",
        "preview_url": f"/media/preview/{pid}{rot_qs}",
        "original_url": f"/media/original/{pid}{rot_qs}",
        "similarity": (sim_map or {}).get(pid),
        "distance_km": (dist_map or {}).get(pid),
        "collection_ids": (col_map or {}).get(pid, []),
        "album_titles": (album_map or {}).get(pid, []),
    }


def _enrich_photos(
    conn,
    rows: list[Any],
    sim_map: dict[str, float] | None = None,
    dist_map: dict[str, float] | None = None,
) -> list[dict[str, Any]]:
    if not rows:
        return []
    pids = [r["id"] for r in rows]
    placeholders = ",".join("?" for _ in pids)

    col_map: dict[str, list[str]] = {}
    for cr in conn.execute(
        f"SELECT photo_id, collection_id FROM collection_items WHERE photo_id IN ({placeholders})",
        pids,
    ).fetchall():
        col_map.setdefault(cr["photo_id"], []).append(cr["collection_id"])

    album_map: dict[str, list[str]] = {}
    for ar in conn.execute(
        f"""
        SELECT pa.photo_id, a.title
        FROM photo_albums pa
        JOIN albums a ON a.id = pa.album_id
        WHERE pa.photo_id IN ({placeholders})
        """,
        pids,
    ).fetchall():
        album_map.setdefault(ar["photo_id"], []).append(ar["title"])

    dup_counts: dict[str, int] = {}
    dgids = list({r["dup_group_id"] for r in rows if r["dup_group_id"]})
    if dgids:
        dph = ",".join("?" for _ in dgids)
        for dr in conn.execute(
            f"SELECT id, photo_count FROM duplicate_groups WHERE id IN ({dph})", dgids
        ).fetchall():
            dup_counts[dr["id"]] = dr["photo_count"]

    return [
        _row_to_photo(
            r,
            dup_counts=dup_counts,
            col_map=col_map,
            album_map=album_map,
            sim_map=sim_map,
            dist_map=dist_map,
        )
        for r in rows
    ]


@router.get("/library/summary")
def library_summary():
    with db_session() as conn:
        counts = conn.execute(
            """
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN flag = 'pick' THEN 1 ELSE 0 END) AS picked,
                SUM(CASE WHEN flag = 'reject' THEN 1 ELSE 0 END) AS rejected,
                SUM(CASE WHEN flag = 'none' AND rating = 0 THEN 1 ELSE 0 END) AS unreviewed,
                SUM(CASE WHEN curator_score >= 72 AND flag != 'reject' THEN 1 ELSE 0 END) AS top_ai,
                SUM(CASE WHEN is_blurry = 1 AND flag != 'reject' THEN 1 ELSE 0 END) AS blurry,
                SUM(CASE WHEN ai_indexed = 1 THEN 1 ELSE 0 END) AS ai_indexed,
                SUM(CASE WHEN rating >= 4 THEN 1 ELSE 0 END) AS four_plus
            FROM photos
            """
        ).fetchone()

        dup_unresolved = conn.execute(
            "SELECT COUNT(*) FROM duplicate_groups WHERE resolved = 0"
        ).fetchone()[0]
        dup_total = conn.execute("SELECT COUNT(*) FROM duplicate_groups").fetchone()[0]
        people_count = conn.execute(
            "SELECT COUNT(*) FROM people WHERE hidden = 0 AND face_count > 0"
        ).fetchone()[0]
        faces_count = conn.execute("SELECT COUNT(*) FROM faces WHERE dismissed = 0").fetchone()[0]
        face_indexed = conn.execute(
            "SELECT COUNT(*) FROM photos WHERE media_type = 'photo' AND face_indexed = 1"
        ).fetchone()[0]
        geotagged = conn.execute(
            "SELECT COUNT(*) FROM photos WHERE lat IS NOT NULL AND lon IS NOT NULL AND NOT (lat = 0 AND lon = 0) AND flag != 'reject'"
        ).fetchone()[0]

        top_people = [
            {
                "id": r["id"],
                "name": r["name"] or "",
                "photo_count": r["photo_count"],
                "face_count": r["face_count"],
                "cover_face_url": f"/media/face/{r['cover_face_id']}" if r["cover_face_id"] else None,
            }
            for r in conn.execute(
                """
                SELECT id, name, cover_face_id, face_count, photo_count
                FROM people
                WHERE hidden = 0 AND face_count > 0
                ORDER BY (CASE WHEN TRIM(name) != '' THEN 0 ELSE 1 END) ASC, photo_count DESC
                LIMIT 16
                """
            ).fetchall()
        ]

        years = [
            {"year": r["year"], "count": r["cnt"]}
            for r in conn.execute(
                """
                SELECT year, COUNT(*) AS cnt
                FROM photos
                WHERE year IS NOT NULL
                GROUP BY year
                ORDER BY year DESC
                """
            ).fetchall()
        ]

        albums = [
            dict(r)
            for r in conn.execute(
                """
                SELECT a.id, a.source_id, a.title, a.description, a.photo_count, s.name AS source_name
                FROM albums a
                JOIN sources s ON s.id = a.source_id
                WHERE a.photo_count > 0
                ORDER BY a.photo_count DESC, a.title ASC
                """
            ).fetchall()
        ]

        collections = [
            dict(r)
            for r in conn.execute(
                """
                SELECT c.*,
                       (SELECT COUNT(*) FROM collection_items ci WHERE ci.collection_id = c.id) AS photo_count
                FROM collections c
                ORDER BY c.updated_at DESC
                """
            ).fetchall()
        ]

        sources = [dict(r) for r in conn.execute("SELECT * FROM sources ORDER BY created_at DESC").fetchall()]

    return {
        "counts": {
            "total": counts["total"] or 0,
            "picked": counts["picked"] or 0,
            "rejected": counts["rejected"] or 0,
            "unreviewed": counts["unreviewed"] or 0,
            "top_ai": counts["top_ai"] or 0,
            "blurry": counts["blurry"] or 0,
            "ai_indexed": counts["ai_indexed"] or 0,
            "four_plus": counts["four_plus"] or 0,
            "dup_unresolved": dup_unresolved,
            "dup_total": dup_total,
            "people": people_count,
            "faces": faces_count,
            "face_indexed": face_indexed,
            "geotagged": geotagged,
        },
        "years": years,
        "albums": albums,
        "collections": collections,
        "sources": sources,
        "people": top_people,
    }


@router.get("/photos")
def query_photos(
    view: str = Query(default="all"),
    source_id: str | None = None,
    album_id: str | None = None,
    collection_id: str | None = None,
    person_ids: str | None = None,
    exact_people: bool = Query(default=False),
    has_faces: bool | None = None,
    bbox: str | None = None,  # west,south,east,north
    near_lat: float | None = Query(default=None, ge=-90.0, le=90.0),
    near_lon: float | None = Query(default=None, ge=-180.0, le=180.0),
    near_km: float = Query(default=5.0, ge=0.05, le=2000.0),
    around_time: str | None = None,
    window_hours: float = Query(default=48.0, ge=1.0, le=8760.0),
    year: int | None = None,
    flag: str | None = None,
    min_rating: int = Query(default=0, ge=0, le=5),
    min_score: float = Query(default=0.0, ge=0.0, le=100.0),
    media_type: str | None = None,
    q: str | None = None,
    search_mode: str = Query(default="auto"),  # auto | semantic | text
    sort: str = Query(default="date_desc"),
    limit: int = Query(default=200, ge=1, le=3000),
    offset: int = Query(default=0, ge=0),
):
    where: list[str] = ["1=1"]
    params: list[Any] = []
    joins: list[str] = ["JOIN sources s ON s.id = p.source_id"]

    if view == "picked":
        where.append("p.flag = 'pick'")
    elif view == "rejected":
        where.append("p.flag = 'reject'")
    elif view == "unreviewed":
        where.append("p.flag = 'none' AND p.rating = 0")
    elif view == "top_ai":
        where.append("p.curator_score >= 72 AND p.flag != 'reject'")
    elif view == "blurry":
        where.append("p.is_blurry = 1 AND p.flag != 'reject'")
    elif view == "duplicates":
        where.append("p.dup_group_id IS NOT NULL")

    if source_id:
        where.append("p.source_id = ?")
        params.append(source_id)
    if album_id:
        joins.append("JOIN photo_albums pa ON pa.photo_id = p.id")
        where.append("pa.album_id = ?")
        params.append(album_id)
    if collection_id:
        joins.append("JOIN collection_items ci ON ci.photo_id = p.id")
        where.append("ci.collection_id = ?")
        params.append(collection_id)
    if person_ids:
        plist = [x.strip() for x in person_ids.split(",") if x.strip()]
        for pid_filter in plist:
            where.append(
                "p.id IN (SELECT f.photo_id FROM faces f WHERE f.person_id = ? AND f.dismissed = 0)"
            )
            params.append(pid_filter)
        if exact_people and plist:
            ph_p = ",".join("?" for _ in plist)
            where.append(
                f"NOT EXISTS (SELECT 1 FROM faces f WHERE f.photo_id = p.id AND f.dismissed = 0 AND (f.person_id IS NULL OR f.person_id NOT IN ({ph_p})))"
            )
            params.extend(plist)
    if has_faces is True:
        where.append("p.face_count > 0")
    elif has_faces is False:
        where.append("p.face_count = 0")
    if bbox:
        try:
            west, south, east, north = [float(x) for x in bbox.split(",")]
            where.append("p.lat IS NOT NULL AND p.lon IS NOT NULL AND NOT (p.lat = 0 AND p.lon = 0)")
            where.append("p.lat BETWEEN ? AND ?")
            params.extend([min(south, north), max(south, north)])
            if west <= east:
                where.append("p.lon BETWEEN ? AND ?")
                params.extend([west, east])
            else:
                # Antimeridian wrap
                where.append("(p.lon >= ? OR p.lon <= ?)")
                params.extend([west, east])
        except Exception:
            pass
    has_near = near_lat is not None and near_lon is not None
    if has_near:
        assert near_lat is not None and near_lon is not None
        min_lat, max_lat, min_lon, max_lon = _bbox_for_radius(near_lat, near_lon, near_km)
        where.append("p.lat IS NOT NULL AND p.lon IS NOT NULL AND NOT (p.lat = 0 AND p.lon = 0)")
        where.append("p.lat BETWEEN ? AND ?")
        params.extend([min_lat, max_lat])
        if min_lon >= -180.0 and max_lon <= 180.0:
            where.append("p.lon BETWEEN ? AND ?")
            params.extend([min_lon, max_lon])
        else:
            w_lon = ((min_lon + 180.0) % 360.0) - 180.0
            e_lon = ((max_lon + 180.0) % 360.0) - 180.0
            where.append("(p.lon >= ? OR p.lon <= ?)")
            params.extend([w_lon, e_lon])
    if year is not None:
        where.append("p.year = ?")
        params.append(year)
    if around_time:
        try:
            dt = datetime.fromisoformat(around_time.strip().replace("Z", "").replace(" ", "T"))
            delta = timedelta(hours=window_hours)
            start_iso = (dt - delta).strftime("%Y-%m-%dT%H:%M:%S")
            end_iso = (dt + delta).strftime("%Y-%m-%dT%H:%M:%S")
            where.append("p.taken_at IS NOT NULL AND p.taken_at BETWEEN ? AND ?")
            params.extend([start_iso, end_iso])
        except Exception:
            pass
    if flag and flag in ("none", "pick", "reject"):
        where.append("p.flag = ?")
        params.append(flag)
    if min_rating > 0:
        where.append("p.rating >= ?")
        params.append(min_rating)
    if min_score > 0:
        where.append("COALESCE(p.curator_score, 0) >= ?")
        params.append(min_score)
    if media_type in ("photo", "video"):
        where.append("p.media_type = ?")
        params.append(media_type)

    sim_map: dict[str, float] = {}
    used_semantic = False
    query_str = (q or "").strip()

    def _is_literal_lookup(s: str) -> bool:
        low = s.lower()
        if re.search(r"\.(jpe?g|png|heic|heif|webp|gif|mp4|mov|avi|m4v)$", low):
            return True
        if re.match(r"^(pxl|img|mvimg|vid|dsc|dcim)[_-]", low):
            return True
        if "_" in low and re.search(r"\d{4,}", low):
            return True
        return False

    if query_str:
        literal_only = search_mode == "text" or (search_mode == "auto" and _is_literal_lookup(query_str))
        # Try CLIP semantic search when indexed (auto or semantic mode, excluding filename/ID lookups)
        if not literal_only and search_mode in ("auto", "semantic"):
            sem_hits = vision_ai.semantic_search(query_str, top_k=300)
            if sem_hits:
                used_semantic = True
                sim_map = dict(sem_hits)

        if used_semantic:
            # Combine semantic matches with direct text matches (filename/title/caption/tags/person)
            sem_ids = list(sim_map.keys())
            ph = ",".join("?" for _ in sem_ids)
            like = f"%{query_str}%"
            where.append(
                f"(p.id IN ({ph}) OR p.title LIKE ? OR p.caption LIKE ? OR p.tags_json LIKE ? OR p.filename LIKE ? OR p.camera_model LIKE ? OR p.id IN (SELECT f.photo_id FROM faces f JOIN people pe ON pe.id = f.person_id WHERE f.dismissed = 0 AND pe.name LIKE ?))"
            )
            params.extend(sem_ids)
            params.extend([like, like, like, like, like, like])
        else:
            like = f"%{query_str}%"
            where.append(
                "(p.title LIKE ? OR p.caption LIKE ? OR p.tags_json LIKE ? OR p.filename LIKE ? OR p.camera_model LIKE ? OR p.id IN (SELECT f.photo_id FROM faces f JOIN people pe ON pe.id = f.person_id WHERE f.dismissed = 0 AND pe.name LIKE ?))"
            )
            params.extend([like, like, like, like, like, like])

    order_map = {
        "date_desc": "p.taken_at DESC, p.id DESC",
        "date_asc": "p.taken_at ASC, p.id ASC",
        "curator_desc": "COALESCE(p.curator_score, -1) DESC, p.taken_at DESC",
        "sharpness_desc": "COALESCE(p.sharpness_score, -1) DESC, p.taken_at DESC",
        "aesthetic_desc": "COALESCE(p.aesthetic_score, -1) DESC, p.taken_at DESC",
        "rating_desc": "p.rating DESC, COALESCE(p.curator_score, -1) DESC, p.taken_at DESC",
    }
    if collection_id and sort == "date_desc":
        order_sql = "ci.position ASC"
    else:
        order_sql = order_map.get(sort, "p.taken_at DESC, p.id DESC")

    join_sql = " ".join(joins)
    where_sql = " AND ".join(where)

    dist_map: dict[str, float] = {}
    with db_session() as conn:
        if has_near:
            assert near_lat is not None and near_lon is not None
            cand_rows = conn.execute(
                f"""
                SELECT DISTINCT p.*, s.name AS source_name, s.type AS source_type
                FROM photos p {join_sql}
                WHERE {where_sql}
                ORDER BY {order_sql}
                """,
                params,
            ).fetchall()
            filtered_rows = []
            for r in cand_rows:
                dkm = _haversine_km(near_lat, near_lon, float(r["lat"]), float(r["lon"]))
                if dkm <= near_km:
                    dist_map[r["id"]] = round(dkm, 3)
                    filtered_rows.append(r)

            if used_semantic:
                q_low = query_str.lower()
                filtered_rows.sort(
                    key=lambda r: sim_map.get(r["id"], 0.16)
                    + (1.0 if q_low in f"{r['title']} {r['caption']} {r['tags_json']} {r['filename']}".lower() else 0.0),
                    reverse=True,
                )
            elif sort == "distance_asc":
                filtered_rows.sort(key=lambda r: (dist_map.get(r["id"], 99999.0), -(r["curator_score"] or 0.0)))

            total = len(filtered_rows)
            page_rows = filtered_rows[offset : offset + limit]
        elif used_semantic:
            total = conn.execute(
                f"SELECT COUNT(DISTINCT p.id) FROM photos p {join_sql} WHERE {where_sql}",
                params,
            ).fetchone()[0]
            rows = conn.execute(
                f"""
                SELECT DISTINCT p.*, s.name AS source_name, s.type AS source_type
                FROM photos p {join_sql}
                WHERE {where_sql}
                """,
                params,
            ).fetchall()
            q_low = query_str.lower()

            def sem_rank(r) -> float:
                base = sim_map.get(r["id"], 0.16)
                text_blob = f"{r['title']} {r['caption']} {r['tags_json']} {r['filename']}".lower()
                bonus = 1.0 if q_low in text_blob else 0.0
                return base + bonus

            rows_sorted = sorted(rows, key=sem_rank, reverse=True)
            page_rows = rows_sorted[offset : offset + limit]
        else:
            total = conn.execute(
                f"SELECT COUNT(DISTINCT p.id) FROM photos p {join_sql} WHERE {where_sql}",
                params,
            ).fetchone()[0]
            page_rows = conn.execute(
                f"""
                SELECT DISTINCT p.*, s.name AS source_name, s.type AS source_type
                FROM photos p {join_sql}
                WHERE {where_sql}
                ORDER BY {order_sql}
                LIMIT ? OFFSET ?
                """,
                [*params, limit, offset],
            ).fetchall()

        photos = _enrich_photos(
            conn,
            page_rows,
            sim_map=sim_map if used_semantic else None,
            dist_map=dist_map if has_near else None,
        )

    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "used_semantic": used_semantic,
        "photos": photos,
    }


@router.get("/photos/geo")
def query_geo_photos(
    year: int | None = None,
    source_id: str | None = None,
    flag: str | None = None,
    min_rating: int = Query(default=0, ge=0, le=5),
    top_ai: bool = Query(default=False),
    person_ids: str | None = None,
):
    """Lightweight geolocation index of all geotagged photos for 60fps map clustering."""
    where = [
        "p.lat IS NOT NULL",
        "p.lon IS NOT NULL",
        "NOT (p.lat = 0 AND p.lon = 0)",
        "p.lat BETWEEN -90 AND 90",
        "p.lon BETWEEN -180 AND 180",
    ]
    params: list[Any] = []
    if year is not None:
        where.append("p.year = ?")
        params.append(year)
    if source_id:
        where.append("p.source_id = ?")
        params.append(source_id)
    if flag in ("pick", "reject", "none"):
        where.append("p.flag = ?")
        params.append(flag)
    else:
        where.append("p.flag != 'reject'")
    if min_rating > 0:
        where.append("p.rating >= ?")
        params.append(min_rating)
    if top_ai:
        where.append("p.curator_score >= 72")
    if person_ids:
        for pid_filter in [x.strip() for x in person_ids.split(",") if x.strip()]:
            where.append(
                "EXISTS (SELECT 1 FROM faces f WHERE f.photo_id = p.id AND f.person_id = ? AND f.dismissed = 0)"
            )
            params.append(pid_filter)

    with db_session() as conn:
        rows = conn.execute(
            f"""
            SELECT p.id, p.lat, p.lon, p.taken_at, p.year, p.rating, p.flag,
                   p.curator_score, p.title, p.filename, p.focal_x, p.focal_y, p.rotation
            FROM photos p
            WHERE {' AND '.join(where)}
            ORDER BY COALESCE(p.curator_score, 0) DESC, p.taken_at DESC
            """,
            params,
        ).fetchall()

    points = [
        {
            "id": r["id"],
            "lat": r["lat"],
            "lon": r["lon"],
            "taken_at": r["taken_at"],
            "year": r["year"],
            "rating": r["rating"],
            "flag": r["flag"],
            "curator_score": r["curator_score"],
            "title": r["title"] or r["filename"],
            "focal_x": r["focal_x"] if r["focal_x"] is not None else 0.5,
            "focal_y": r["focal_y"] if r["focal_y"] is not None else 0.5,
            "thumb_url": f"/media/thumb/{r['id']}" + (f"?r={r['rotation']}" if r["rotation"] else ""),
        }
        for r in rows
    ]
    return {"total": len(points), "points": points}


@router.get("/geo/reverse")
async def reverse_geocode(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lon: float = Query(..., ge=-180.0, le=180.0),
):
    """
    Reverse-geocodes GPS coordinates into city/region + precise street/landmark,
    permanently caching results in SQLite kv_store (~11m precision) for instant repeat loads.
    """
    cache_key = f"geo_rev:{lat:.4f},{lon:.4f}"
    with db_session() as conn:
        cached = conn.execute("SELECT value_json FROM kv_store WHERE key = ?", (cache_key,)).fetchone()
        if cached:
            return json.loads(cached["value_json"])

    result = {
        "lat": lat,
        "lon": lon,
        "city": "",
        "region": "",
        "country": "",
        "city_line": "",
        "precise": "",
        "full_address": "",
    }

    async with httpx.AsyncClient(timeout=8.0) as http:
        # 1. Primary: Esri ArcGIS World Reverse Geocoder (free, no key, crisp street + POI + city)
        try:
            resp = await http.get(
                "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode",
                params={"location": f"{lon},{lat}", "f": "pjson", "outSR": 4326},
            )
            if resp.status_code == 200:
                addr = (resp.json() or {}).get("address") or {}
                city = (addr.get("City") or addr.get("Subregion") or "").strip()
                region = (addr.get("Region") or "").strip()
                country = (addr.get("CntryName") or addr.get("CountryCode") or "").strip()
                place = (addr.get("PlaceName") or "").strip()
                street = (addr.get("Address") or "").strip()
                neighborhood = (addr.get("Neighborhood") or "").strip()

                city_parts = []
                for part in (city, region, country):
                    if part and part not in city_parts:
                        city_parts.append(part)

                precise_parts = []
                for part in (place, street, neighborhood):
                    if part and part not in precise_parts and part != city:
                        precise_parts.append(part)

                result.update({
                    "city": city,
                    "region": region,
                    "country": country,
                    "city_line": ", ".join(city_parts),
                    "precise": " · ".join(precise_parts[:2]),
                    "full_address": (addr.get("LongLabel") or addr.get("Match_addr") or "").strip(),
                })
        except Exception:
            pass

        # 2. Fallback: OpenStreetMap Nominatim if Esri returned no city/address
        if not result["city_line"] and not result["full_address"]:
            try:
                resp = await http.get(
                    "https://nominatim.openstreetmap.org/reverse",
                    params={"format": "jsonv2", "lat": lat, "lon": lon, "zoom": 18, "addressdetails": 1},
                    headers={"User-Agent": "LuminaPhotoCurator/1.0 (local personal app)"},
                )
                if resp.status_code == 200:
                    data = resp.json() or {}
                    a = data.get("address") or {}
                    city = (a.get("city") or a.get("town") or a.get("village") or a.get("county") or "").strip()
                    region = (a.get("state") or "").strip()
                    country = (a.get("country") or "").strip()
                    precise = (
                        data.get("name")
                        or a.get("tourism")
                        or a.get("leisure")
                        or " ".join(x for x in (a.get("house_number"), a.get("road")) if x)
                        or a.get("suburb")
                        or ""
                    ).strip()
                    city_parts = [p for p in (city, region, country) if p]
                    result.update({
                        "city": city,
                        "region": region,
                        "country": country,
                        "city_line": ", ".join(dict.fromkeys(city_parts)),
                        "precise": precise if precise != city else "",
                        "full_address": (data.get("display_name") or "").strip(),
                    })
            except Exception:
                pass

    if result["city_line"] or result["full_address"]:
        with db_session(write=True) as conn:
            conn.execute(
                """
                INSERT INTO kv_store (key, value_json, updated_at) VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (cache_key, json.dumps(result), utc_now_iso()),
            )
    return result


@router.get("/photos/{photo_id}")
def get_photo(photo_id: str):
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT p.*, s.name AS source_name, s.type AS source_type
            FROM photos p
            JOIN sources s ON s.id = p.source_id
            WHERE p.id = ?
            """,
            (photo_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Photo not found")
        return _enrich_photos(conn, [row])[0]


@router.get("/photos/{photo_id}/similar")
def get_similar_photos(photo_id: str, limit: int = Query(default=18, ge=1, le=60)):
    hits = vision_ai.find_similar(photo_id, top_k=limit)
    if not hits:
        return {"photos": [], "indexed": False}
    sim_map = dict(hits)
    ids = [h[0] for h in hits]
    ph = ",".join("?" for _ in ids)
    with db_session() as conn:
        rows = conn.execute(
            f"""
            SELECT p.*, s.name AS source_name, s.type AS source_type
            FROM photos p
            JOIN sources s ON s.id = p.source_id
            WHERE p.id IN ({ph})
            """,
            ids,
        ).fetchall()
        enriched = _enrich_photos(conn, rows, sim_map=sim_map)
    enriched.sort(key=lambda x: x.get("similarity") or 0.0, reverse=True)
    return {"photos": enriched, "indexed": True}


@router.get("/photos/{photo_id}/nearby")
def get_nearby_photos(
    photo_id: str,
    radius_km: float = Query(default=5.0, ge=0.05, le=500.0),
    limit: int = Query(default=12, ge=1, le=60),
):
    with db_session() as conn:
        cur = conn.execute("SELECT lat, lon FROM photos WHERE id = ?", (photo_id,)).fetchone()
        if not cur or cur["lat"] is None or cur["lon"] is None or (cur["lat"] == 0 and cur["lon"] == 0):
            return {"total": 0, "radius_km": radius_km, "photos": []}

        lat, lon = float(cur["lat"]), float(cur["lon"])
        min_lat, max_lat, min_lon, max_lon = _bbox_for_radius(lat, lon, radius_km)
        if min_lon >= -180.0 and max_lon <= 180.0:
            lon_clause = "p.lon BETWEEN ? AND ?"
            lon_params = [min_lon, max_lon]
        else:
            lon_clause = "(p.lon >= ? OR p.lon <= ?)"
            lon_params = [((min_lon + 180.0) % 360.0) - 180.0, ((max_lon + 180.0) % 360.0) - 180.0]

        rows = conn.execute(
            f"""
            SELECT p.*, s.name AS source_name, s.type AS source_type
            FROM photos p
            JOIN sources s ON s.id = p.source_id
            WHERE p.id != ? AND p.flag != 'reject'
              AND p.lat IS NOT NULL AND p.lon IS NOT NULL AND NOT (p.lat = 0 AND p.lon = 0)
              AND p.lat BETWEEN ? AND ? AND {lon_clause}
            """,
            [photo_id, min_lat, max_lat, *lon_params],
        ).fetchall()

        dist_map: dict[str, float] = {}
        matched = []
        for r in rows:
            dkm = _haversine_km(lat, lon, float(r["lat"]), float(r["lon"]))
            if dkm <= radius_km:
                dist_map[r["id"]] = round(dkm, 3)
                matched.append(r)

        matched.sort(key=lambda r: (dist_map[r["id"]], -(r["curator_score"] or 0.0)))
        enriched = _enrich_photos(conn, matched[:limit], dist_map=dist_map)

    return {"total": len(matched), "radius_km": radius_km, "photos": enriched}


@router.patch("/photos/{photo_id}")
def update_photo(photo_id: str, payload: PhotoUpdate):
    updates: list[str] = []
    params: list[Any] = []
    if payload.rating is not None:
        updates.append("rating = ?")
        params.append(payload.rating)
    if payload.flag is not None:
        updates.append("flag = ?")
        params.append(payload.flag)
    if payload.title is not None:
        updates.append("title = ?")
        params.append(payload.title)
    if payload.caption is not None:
        updates.append("caption = ?")
        params.append(payload.caption)
    if payload.tags is not None:
        updates.append("tags_json = ?")
        params.append(json.dumps(payload.tags))

    if not updates:
        return get_photo(photo_id)

    updates.append("updated_at = ?")
    params.append(utc_now_iso())
    params.append(photo_id)

    with db_session(write=True) as conn:
        cur = conn.execute(f"UPDATE photos SET {', '.join(updates)} WHERE id = ?", params)
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Photo not found")
    return get_photo(photo_id)


@router.post("/photos/{photo_id}/rotate")
def rotate_photo(photo_id: str, payload: PhotoRotateRequest):
    """
    Non-destructively updates default clockwise rotation (0 | 90 | 180 | 270),
    regenerates WebP thumbnail & preview, and rotates focal point + face bounding boxes in sync.
    """
    with db_session() as conn:
        row = conn.execute(
            "SELECT id, file_path, media_type, rotation, focal_x, focal_y FROM photos WHERE id = ?",
            (photo_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Photo not found")

    old_rot = int(row["rotation"] or 0) % 360
    if payload.rotation is not None:
        new_rot = (int(payload.rotation) // 90 * 90) % 360
    elif payload.delta is not None:
        new_rot = (old_rot + int(payload.delta)) % 360
    else:
        new_rot = (old_rot + 90) % 360

    steps_cw = ((new_rot - old_rot) % 360) // 90

    # Regenerate thumbnail & preview immediately with new orientation
    orig_w, orig_h, thumb_img = generate_thumbnails(
        photo_id,
        Path(row["file_path"]),
        media_type=row["media_type"],
        make_preview=True,
        rotation=new_rot,
        force=True,
    )
    aspect = round(orig_w / orig_h, 4) if (orig_w and orig_h and orig_h > 0) else None

    fx = float(row["focal_x"] if row["focal_x"] is not None else 0.5)
    fy = float(row["focal_y"] if row["focal_y"] is not None else 0.5)
    for _ in range(steps_cw):
        fx, fy = round(1.0 - fy, 4), round(fx, 4)

    now = utc_now_iso()
    with db_session(write=True) as conn:
        conn.execute(
            """
            UPDATE photos SET
                rotation = ?,
                width = COALESCE(?, width),
                height = COALESCE(?, height),
                aspect_ratio = COALESCE(?, aspect_ratio),
                focal_x = ?,
                focal_y = ?,
                thumb_ready = MAX(thumb_ready, ?),
                updated_at = ?
            WHERE id = ?
            """,
            (new_rot, orig_w, orig_h, aspect, fx, fy, 1 if thumb_img is not None else 0, now, photo_id),
        )

        # Keep detected face bounding boxes aligned with rotated orientation
        if steps_cw > 0:
            face_rows = conn.execute(
                "SELECT id, bbox_x, bbox_y, bbox_w, bbox_h FROM faces WHERE photo_id = ?",
                (photo_id,),
            ).fetchall()
            for fr in face_rows:
                bx, by, bw, bh = float(fr["bbox_x"]), float(fr["bbox_y"]), float(fr["bbox_w"]), float(fr["bbox_h"])
                for _ in range(steps_cw):
                    bx, by, bw, bh = max(0.0, 1.0 - (by + bh)), bx, bh, bw
                conn.execute(
                    "UPDATE faces SET bbox_x = ?, bbox_y = ?, bbox_w = ?, bbox_h = ? WHERE id = ?",
                    (round(bx, 5), round(by, 5), round(bw, 5), round(bh, 5), fr["id"]),
                )

    return get_photo(photo_id)


@router.post("/photos/batch")
def batch_update_photos(payload: PhotoBatchUpdate):
    if not payload.photo_ids:
        return {"updated": 0}
    now = utc_now_iso()
    ph = ",".join("?" for _ in payload.photo_ids)

    with db_session(write=True) as conn:
        updates: list[str] = []
        params: list[Any] = []
        if payload.rating is not None:
            updates.append("rating = ?")
            params.append(payload.rating)
        if payload.flag is not None:
            updates.append("flag = ?")
            params.append(payload.flag)
        if updates:
            updates.append("updated_at = ?")
            params.append(now)
            conn.execute(
                f"UPDATE photos SET {', '.join(updates)} WHERE id IN ({ph})",
                [*params, *payload.photo_ids],
            )

        if payload.add_to_collection_id:
            max_pos = conn.execute(
                "SELECT COALESCE(MAX(position), -1) FROM collection_items WHERE collection_id = ?",
                (payload.add_to_collection_id,),
            ).fetchone()[0]
            for offset, pid in enumerate(payload.photo_ids, start=1):
                conn.execute(
                    """
                    INSERT OR IGNORE INTO collection_items (collection_id, photo_id, position)
                    VALUES (?, ?, ?)
                    """,
                    (payload.add_to_collection_id, pid, max_pos + offset),
                )
            conn.execute(
                "UPDATE collections SET updated_at = ? WHERE id = ?",
                (now, payload.add_to_collection_id),
            )

        if payload.remove_from_collection_id:
            conn.execute(
                f"DELETE FROM collection_items WHERE collection_id = ? AND photo_id IN ({ph})",
                [payload.remove_from_collection_id, *payload.photo_ids],
            )
            conn.execute(
                "UPDATE collections SET updated_at = ? WHERE id = ?",
                (now, payload.remove_from_collection_id),
            )

    return {"updated": len(payload.photo_ids)}
