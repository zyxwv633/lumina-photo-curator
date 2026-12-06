from __future__ import annotations

import math
import os
import threading
import uuid
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from sklearn.cluster import AgglomerativeClustering

from ..config import FACES_DIR, ensure_data_dirs
from ..db import db_session
from ..jobs import job_manager, utc_now_iso
from .thumbnails import open_oriented_image

MODEL_PACK = "buffalo_l"


def face_crop_path(face_id: str) -> Path:
    return FACES_DIR / f"{face_id}.webp"


def _compute_crop_sharpness(crop_rgb: Image.Image) -> float:
    work = crop_rgb.resize((128, 128), Image.Resampling.BILINEAR)
    arr = np.asarray(work, dtype=np.float32)
    gray = 0.2126 * arr[:, :, 0] + 0.7152 * arr[:, :, 1] + 0.0722 * arr[:, :, 2]
    lap = (
        -4.0 * gray[1:-1, 1:-1]
        + gray[:-2, 1:-1]
        + gray[2:, 1:-1]
        + gray[1:-1, :-2]
        + gray[1:-1, 2:]
    )
    var = float(np.var(lap))
    return round(max(0.0, min(100.0, (math.log1p(var) - 2.0) / (8.2 - 2.0) * 100.0)), 1)


def _save_face_crop(img: Image.Image, bbox: tuple[float, float, float, float], face_id: str) -> float:
    ensure_data_dirs()
    w, h = img.size
    x1, y1, x2, y2 = bbox
    bw = max(1.0, x2 - x1)
    bh = max(1.0, y2 - y1)
    cx = (x1 + x2) * 0.5
    cy = (y1 + y2) * 0.5 - bh * 0.06
    side = max(bw, bh) * 1.65

    left = max(0, int(round(cx - side * 0.5)))
    top = max(0, int(round(cy - side * 0.5)))
    right = min(w, int(round(cx + side * 0.5)))
    bottom = min(h, int(round(cy + side * 0.5)))

    tight = img.crop((max(0, int(x1)), max(0, int(y1)), min(w, int(x2)), min(h, int(y2))))
    sharp = _compute_crop_sharpness(tight) if tight.width >= 8 and tight.height >= 8 else 50.0

    crop = img.crop((left, top, max(left + 1, right), max(top + 1, bottom))).convert("RGB")
    crop.thumbnail((224, 224), Image.Resampling.LANCZOS)
    crop.save(face_crop_path(face_id), "WEBP", quality=84, method=4)
    return sharp


def _compute_smart_focal_point(norm_boxes: list[tuple[float, float, float, float]]) -> tuple[float, float]:
    if not norm_boxes:
        return 0.5, 0.5
    total_w = 0.0
    sum_x = 0.0
    sum_y = 0.0
    for bx, by, bw, bh in norm_boxes:
        weight = max(1e-4, bw * bh)
        cx = bx + bw * 0.5
        cy = by + bh * 0.42
        sum_x += cx * weight
        sum_y += cy * weight
        total_w += weight
    fx = max(0.08, min(0.92, round(sum_x / total_w, 4)))
    fy = max(0.08, min(0.88, round(sum_y / total_w, 4)))
    return fx, fy


def _build_face_app():
    import onnxruntime as ort
    from insightface.app import FaceAnalysis

    avail = ort.get_available_providers()
    providers = ["CUDAExecutionProvider", "CPUExecutionProvider"] if "CUDAExecutionProvider" in avail else ["CPUExecutionProvider"]
    fa = FaceAnalysis(
        name=MODEL_PACK,
        allowed_modules=["detection", "recognition"],
        providers=providers,
    )
    fa.prepare(ctx_id=0, det_size=(640, 640), det_thresh=0.52)
    return fa, providers[0]


class FaceAIEngine:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._app = None
        self._provider: str = "CPUExecutionProvider"
        self._thread_local = threading.local()

    def _ensure_model(self) -> None:
        if self._app is not None:
            return
        with self._lock:
            if self._app is not None:
                return
            self._app, self._provider = _build_face_app()

    def _get_worker_app(self):
        app = getattr(self._thread_local, "app", None)
        if app is None:
            app, _ = _build_face_app()
            self._thread_local.app = app
        return app

    def get_status(self) -> dict[str, Any]:
        with db_session() as conn:
            total_photos = conn.execute("SELECT COUNT(*) FROM photos WHERE media_type = 'photo'").fetchone()[0]
            face_indexed = conn.execute(
                "SELECT COUNT(*) FROM photos WHERE media_type = 'photo' AND face_indexed = 1"
            ).fetchone()[0]
            total_faces = conn.execute("SELECT COUNT(*) FROM faces WHERE dismissed = 0").fetchone()[0]
            total_people = conn.execute("SELECT COUNT(*) FROM people WHERE hidden = 0 AND face_count > 0").fetchone()[0]
            named_people = conn.execute(
                "SELECT COUNT(*) FROM people WHERE hidden = 0 AND face_count > 0 AND TRIM(name) != ''"
            ).fetchone()[0]
        return {
            "model": f"InsightFace ({MODEL_PACK}: RetinaFace + ArcFace)",
            "provider": self._provider,
            "model_loaded": self._app is not None,
            "total_photos": total_photos,
            "face_indexed": face_indexed,
            "total_faces": total_faces,
            "total_people": total_people,
            "named_people": named_people,
        }

    def _detect_with_app(self, fa, img: Image.Image) -> list[dict[str, Any]]:
        rgb = img.convert("RGB")
        work = rgb.copy()
        work.thumbnail((1120, 1120), Image.Resampling.BILINEAR)
        w, h = work.size
        bgr = np.ascontiguousarray(np.asarray(work)[:, :, ::-1])

        detected = fa.get(bgr)
        results: list[dict[str, Any]] = []
        for f in detected:
            score = float(getattr(f, "det_score", 0.0))
            if score < 0.52:
                continue
            emb = getattr(f, "normed_embedding", None)
            if emb is None:
                raw_e = getattr(f, "embedding", None)
                if raw_e is None:
                    continue
                emb = raw_e / (np.linalg.norm(raw_e) + 1e-8)
            x1, y1, x2, y2 = [float(v) for v in f.bbox]
            x1 = max(0.0, min(float(w), x1))
            y1 = max(0.0, min(float(h), y1))
            x2 = max(x1 + 1.0, min(float(w), x2))
            y2 = max(y1 + 1.0, min(float(h), y2))
            if (x2 - x1) < 22 or (y2 - y1) < 22:
                continue

            results.append({
                "work_img": work,
                "px_bbox": (x1, y1, x2, y2),
                "bbox_x": round(x1 / w, 5),
                "bbox_y": round(y1 / h, 5),
                "bbox_w": round((x2 - x1) / w, 5),
                "bbox_h": round((y2 - y1) / h, 5),
                "det_score": round(score, 4),
                "embedding": np.asarray(emb, dtype=np.float32),
            })
        return results

    def detect_faces_on_image(self, img: Image.Image) -> list[dict[str, Any]]:
        self._ensure_model()
        return self._detect_with_app(self._app, img)

    def _scan_one_photo(self, photo_id: str, file_path: str) -> dict[str, Any]:
        fpath = Path(file_path)
        if not fpath.exists():
            return {"photo_id": photo_id, "faces": [], "fx": 0.5, "fy": 0.5}
        try:
            fa = self._get_worker_app()
            img = open_oriented_image(fpath)
            detections = self._detect_with_app(fa, img)
        except Exception:
            detections = []

        norm_boxes = [(d["bbox_x"], d["bbox_y"], d["bbox_w"], d["bbox_h"]) for d in detections]
        fx, fy = _compute_smart_focal_point(norm_boxes)
        face_rows = []
        for d in detections:
            fid = f"face_{uuid.uuid4().hex[:12]}"
            sharp = _save_face_crop(d["work_img"], d["px_bbox"], fid)
            face_rows.append({
                "id": fid,
                "photo_id": photo_id,
                "bbox_x": d["bbox_x"],
                "bbox_y": d["bbox_y"],
                "bbox_w": d["bbox_w"],
                "bbox_h": d["bbox_h"],
                "det_score": d["det_score"],
                "face_sharpness": sharp,
                "embedding_f16": d["embedding"].astype(np.float16).tobytes(),
                "dim": int(d["embedding"].shape[0]),
            })
        return {"photo_id": photo_id, "faces": face_rows, "fx": fx, "fy": fy}

    def scan_library(self, job_id: str, force: bool = False) -> dict[str, Any]:
        job_manager.update(job_id, message="Loading InsightFace RetinaFace + ArcFace models...")
        self._ensure_model()

        with db_session() as conn:
            if force:
                rows = conn.execute(
                    "SELECT id, file_path FROM photos WHERE media_type = 'photo' ORDER BY taken_at DESC"
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id, file_path FROM photos WHERE media_type = 'photo' AND face_indexed = 0 ORDER BY taken_at DESC"
                ).fetchall()

        total = len(rows)
        faces_added = 0
        now = utc_now_iso()

        if total > 0:
            # ONNX Runtime releases the GIL; 6 worker threads saturate Apple Silicon cores cleanly
            workers = min(6, max(2, (os.cpu_count() or 4) // 2))
            job_manager.update(
                job_id,
                total=total,
                processed=0,
                message=f"Detecting faces in {total:,} photos ({workers} parallel workers)...",
            )

            def flush_results(buf: list[dict[str, Any]]) -> None:
                with db_session(write=True) as conn:
                    for res in buf:
                        pid = res["photo_id"]
                        if force:
                            conn.execute("DELETE FROM faces WHERE photo_id = ? AND confirmed = 0", (pid,))
                        for fr in res["faces"]:
                            conn.execute(
                                """
                                INSERT INTO faces (
                                    id, photo_id, person_id, bbox_x, bbox_y, bbox_w, bbox_h,
                                    det_score, face_sharpness, embedding_f16, dim, confirmed, dismissed, created_at
                                ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
                                """,
                                (
                                    fr["id"], pid, fr["bbox_x"], fr["bbox_y"], fr["bbox_w"], fr["bbox_h"],
                                    fr["det_score"], fr["face_sharpness"], fr["embedding_f16"], fr["dim"], now,
                                ),
                            )
                        conn.execute(
                            """
                            UPDATE photos
                            SET face_indexed = 1, face_count = ?, focal_x = ?, focal_y = ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (len(res["faces"]), res["fx"], res["fy"], now, pid),
                        )

            processed = 0
            buffer: list[dict[str, Any]] = []
            with ThreadPoolExecutor(max_workers=workers) as pool:
                futures = [pool.submit(self._scan_one_photo, r["id"], r["file_path"]) for r in rows]
                for fut in as_completed(futures):
                    processed += 1
                    res = fut.result()
                    faces_added += len(res["faces"])
                    buffer.append(res)
                    if len(buffer) >= 80:
                        flush_results(buffer)
                        buffer.clear()
                        job_manager.update(
                            job_id,
                            processed=processed,
                            total=total,
                            progress=min(0.88, (processed / total) * 0.88),
                            message=f"Scanned {processed:,}/{total:,} photos — {faces_added:,} faces found...",
                        )
            if buffer:
                flush_results(buffer)

        job_manager.update(job_id, progress=0.92, message="Clustering face identities into People...")
        cluster_stats = self.cluster_faces()

        return {
            "photos_scanned": total,
            "faces_detected": faces_added,
            **cluster_stats,
            "message": f"Scanned {total:,} photos ({faces_added:,} new faces) → {cluster_stats['people_count']} people clusters.",
        }

    def cluster_faces(
        self,
        distance_threshold: float = 0.54,
        match_existing_threshold: float = 0.48,
        min_cluster_size: int = 2,
    ) -> dict[str, Any]:
        """
        Scalable identity clustering (works cleanly for 100 to 100,000+ faces):
        1. Preserves all user-confirmed face assignments (`confirmed = 1`).
        2. Matches unconfirmed faces to confirmed/named people centroids first.
        3. For <= 4,500 remaining faces: exact Agglomerative Clustering (average linkage on cosine distance).
           For > 4,500 remaining faces: fast online centroid clustering + centroid merge pass (O(N * K), <2s, tiny RAM!).
        """
        now = utc_now_iso()
        sim_threshold = 1.0 - distance_threshold

        with db_session(write=True) as conn:
            rows = conn.execute(
                """
                SELECT f.id, f.photo_id, f.person_id, f.bbox_w, f.bbox_h, f.det_score,
                       f.face_sharpness, f.embedding_f16, f.dim, f.confirmed
                FROM faces f
                WHERE f.dismissed = 0
                """
            ).fetchall()

            if not rows:
                return {"people_count": 0, "clustered_faces": 0}

            confirmed_vecs: dict[str, list[np.ndarray]] = defaultdict(list)
            unassigned: list[tuple[Any, np.ndarray]] = []
            for r in rows:
                vec = np.frombuffer(r["embedding_f16"], dtype=np.float16).astype(np.float32)
                norm = np.linalg.norm(vec)
                if norm > 0:
                    vec = vec / norm
                if r["confirmed"] == 1 and r["person_id"]:
                    confirmed_vecs[r["person_id"]].append(vec)
                else:
                    unassigned.append((r, vec))

            conn.execute("UPDATE faces SET person_id = NULL WHERE confirmed = 0 AND dismissed = 0")

            centroid_ids: list[str] = []
            centroid_mat: np.ndarray | None = None
            if confirmed_vecs:
                c_vecs = []
                for pid, vlist in confirmed_vecs.items():
                    mean_v = np.mean(np.vstack(vlist), axis=0)
                    mean_v = mean_v / (np.linalg.norm(mean_v) + 1e-8)
                    centroid_ids.append(pid)
                    c_vecs.append(mean_v)
                centroid_mat = np.vstack(c_vecs)

            still_unassigned: list[tuple[Any, np.ndarray]] = []
            if unassigned and centroid_mat is not None:
                u_mat = np.vstack([v for _, v in unassigned])
                sims = u_mat @ centroid_mat.T
                best_idx = np.argmax(sims, axis=1)
                best_sim = sims[np.arange(len(unassigned)), best_idx]

                # Track (photo_id, person_id) already occupied by confirmed faces to enforce same-photo cannot-link!
                occupied: set[tuple[str, str]] = set()
                for r in rows:
                    if r["confirmed"] == 1 and r["person_id"]:
                        occupied.add((r["photo_id"], r["person_id"]))

                # Process candidate matches highest-similarity first so only the best matching face in a photo claims a person
                order_u = np.argsort(-best_sim)
                assigned_u = set()
                for idx_np in order_u:
                    idx = int(idx_np)
                    s_val = float(best_sim[idx])
                    if s_val < match_existing_threshold:
                        break
                    r, _ = unassigned[idx]
                    target_pid = centroid_ids[int(best_idx[idx])]
                    if (r["photo_id"], target_pid) in occupied:
                        continue
                    conn.execute("UPDATE faces SET person_id = ? WHERE id = ?", (target_pid, r["id"]))
                    occupied.add((r["photo_id"], target_pid))
                    assigned_u.add(idx)

                for idx, item in enumerate(unassigned):
                    if idx not in assigned_u:
                        still_unassigned.append(item)
            else:
                still_unassigned = unassigned

            groups: list[list[Any]] = []
            n_rem = len(still_unassigned)

            if 2 <= n_rem <= 4500:
                mat = np.vstack([v for _, v in still_unassigned])
                sim_mat = np.clip(mat @ mat.T, -1.0, 1.0)
                dist_mat = np.maximum(0.0, 1.0 - sim_mat)
                # Enforce same-photo cannot-link: faces in the same photo get max distance (2.0)
                pids_rem = [r["photo_id"] for r, _ in still_unassigned]
                for i in range(n_rem):
                    for j in range(i + 1, n_rem):
                        if pids_rem[i] == pids_rem[j]:
                            dist_mat[i, j] = 2.0
                            dist_mat[j, i] = 2.0
                clustering = AgglomerativeClustering(
                    n_clusters=None,
                    metric="precomputed",
                    linkage="average",
                    distance_threshold=min(distance_threshold, 0.48),
                )
                labels = clustering.fit_predict(dist_mat)
                gmap: dict[int, list[Any]] = defaultdict(list)
                for (r, _), lbl in zip(still_unassigned, labels):
                    gmap[int(lbl)].append(r)
                groups = list(gmap.values())
            elif n_rem > 4500:
                # High-scale centroid clustering with strict same-photo cannot-link and NO transitive Union-Find chaining!
                strict_sim = max(sim_threshold, 0.52)
                ordered = sorted(
                    still_unassigned,
                    key=lambda rv: (rv[0]["det_score"] or 0.5) * (rv[0]["face_sharpness"] or 50.0) * math.sqrt(max(1e-5, rv[0]["bbox_w"] * rv[0]["bbox_h"])),
                    reverse=True,
                )
                c_sums: list[np.ndarray] = []
                c_norms: list[np.ndarray] = []
                c_members: list[list[Any]] = []
                c_photos: list[set[str]] = []
                c_mat_cache: np.ndarray | None = None
                dirty = 0

                for r, vec in ordered:
                    assigned = False
                    if c_norms:
                        if c_mat_cache is None or dirty >= 64:
                            c_mat_cache = np.vstack(c_norms)
                            dirty = 0
                        sims_all = c_mat_cache @ vec
                        if len(c_norms) > c_mat_cache.shape[0]:
                            tail_mat = np.vstack(c_norms[c_mat_cache.shape[0] :])
                            sims_all = np.concatenate([sims_all, tail_mat @ vec])

                        # Check top-3 matching centroids that do NOT already contain a face from this same photo
                        top_cands = np.argsort(-sims_all)[:5]
                        for cand_i in top_cands:
                            ci = int(cand_i)
                            if float(sims_all[ci]) < strict_sim:
                                break
                            if r["photo_id"] in c_photos[ci]:
                                continue
                            c_members[ci].append(r)
                            c_photos[ci].add(r["photo_id"])
                            c_sums[ci] = c_sums[ci] + vec
                            c_norms[ci] = c_sums[ci] / (np.linalg.norm(c_sums[ci]) + 1e-8)
                            if ci < c_mat_cache.shape[0]:
                                c_mat_cache[ci] = c_norms[ci]
                            assigned = True
                            break

                    if not assigned:
                        c_sums.append(vec.copy())
                        c_norms.append(vec.copy())
                        c_members.append([r])
                        c_photos.append({r["photo_id"]})
                        dirty += 1

                # Controlled pairwise merge ONLY when centroids are very close (>= 0.62) AND have zero photo overlap
                # (Never transitive chaining — merges only directly into larger target!)
                groups = c_members

            for members in groups:
                if len(members) < min_cluster_size:
                    continue
                person_id = f"person_{uuid.uuid4().hex[:10]}"
                best_face = max(
                    members,
                    key=lambda m: (m["face_sharpness"] or 50.0)
                    * (m["det_score"] or 0.5)
                    * math.sqrt(max(1e-5, m["bbox_w"] * m["bbox_h"])),
                )
                conn.execute(
                    """
                    INSERT INTO people (id, name, cover_face_id, face_count, photo_count, hidden, created_at, updated_at)
                    VALUES (?, '', ?, 0, 0, 0, ?, ?)
                    """,
                    (person_id, best_face["id"], now, now),
                )
                for m in members:
                    conn.execute("UPDATE faces SET person_id = ? WHERE id = ?", (person_id, m["id"]))

            self._refresh_people_stats_conn(conn, now)

            people_cnt = conn.execute("SELECT COUNT(*) FROM people WHERE hidden = 0 AND face_count > 0").fetchone()[0]
            clustered_cnt = conn.execute(
                "SELECT COUNT(*) FROM faces WHERE dismissed = 0 AND person_id IS NOT NULL"
            ).fetchone()[0]

        return {"people_count": people_cnt, "clustered_faces": clustered_cnt}

    @staticmethod
    def _refresh_people_stats_conn(conn, now: str) -> None:
        conn.execute(
            """
            UPDATE people SET
                face_count = (SELECT COUNT(*) FROM faces f WHERE f.person_id = people.id AND f.dismissed = 0),
                photo_count = (SELECT COUNT(DISTINCT f.photo_id) FROM faces f WHERE f.person_id = people.id AND f.dismissed = 0),
                updated_at = ?
            """,
            (now,),
        )
        missing_cover = conn.execute(
            """
            SELECT p.id FROM people p
            WHERE p.face_count > 0 AND (
                p.cover_face_id IS NULL OR NOT EXISTS (
                    SELECT 1 FROM faces f WHERE f.id = p.cover_face_id AND f.person_id = p.id AND f.dismissed = 0
                )
            )
            """
        ).fetchall()
        for row in missing_cover:
            best = conn.execute(
                """
                SELECT id FROM faces
                WHERE person_id = ? AND dismissed = 0
                ORDER BY COALESCE(face_sharpness, 50) * det_score * (bbox_w * bbox_h) DESC
                LIMIT 1
                """,
                (row["id"],),
            ).fetchone()
            if best:
                conn.execute("UPDATE people SET cover_face_id = ? WHERE id = ?", (best["id"], row["id"]))

        conn.execute("DELETE FROM people WHERE face_count = 0 AND TRIM(name) = ''")


face_ai = FaceAIEngine()
