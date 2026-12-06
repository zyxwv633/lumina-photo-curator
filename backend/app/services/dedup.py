from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import datetime
from typing import Any

import numpy as np

from ..db import db_session
from ..jobs import job_manager, utc_now_iso
from .vision_ai import vision_ai


_POPCOUNT_LUT = np.array([bin(i).count("1") for i in range(256)], dtype=np.uint8)


class _UnionFind:
    def __init__(self, items: list[str]) -> None:
        self.parent = {x: x for x in items}

    def find(self, x: str) -> str:
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: str, b: str) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[rb] = ra


def _hex_to_u64(h: str | None) -> int | None:
    if not h:
        return None
    try:
        return int(h, 16)
    except ValueError:
        return None


def _popcount_u64(v: int) -> int:
    return int(_POPCOUNT_LUT[np.array([v], dtype=np.uint64).view(np.uint8)].sum())


def _is_informative_hash(v: int) -> bool:
    """Reject near-constant solid/pitch-black hashes (e.g. 0x0000... or 0xffff...) that cause false matches."""
    bits = _popcount_u64(v)
    return 4 <= bits <= 60


def _parse_ts(taken_at: str | None) -> float | None:
    if not taken_at:
        return None
    try:
        return datetime.fromisoformat(taken_at.replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def detect_duplicates_and_bursts(
    job_id: str | None = None,
    hash_threshold: int = 8,
    clip_burst_threshold: float = 0.92,
    burst_window_seconds: int = 180,
    max_burst_span_seconds: int = 360,
) -> dict[str, Any]:
    """
    Clusters near-duplicates & cohesive camera bursts in two stages to prevent
    single-linkage transitive chaining across unrelated photos:

      Stage 1 (Exact & Perceptual Duplicate Cores):
        1. Exact SHA-256 byte duplicates.
        2. Perceptual hash matches requiring BOTH dHash AND pHash agreement
           (dist_d <= hash_threshold, dist_p <= hash_threshold,
            dist_d + dist_p <= int(hash_threshold * 1.5)), excluding degenerate
           low-entropy solid/dark hashes, and cross-checked with CLIP cosine
           similarity >= 0.92 whenever embeddings are available.

      Stage 2 (Cohesive Camera Bursts):
        Agglomeratively merges duplicate cores taken within `burst_window_seconds`
        (same source) sorted by highest CLIP similarity first, enforcing:
        - Complete-linkage visual cohesion floor between every pair of merged cores
          (min pairwise cosine >= clip_burst_threshold - 0.05, floor 0.84)
        - Bounded total burst time span per source (<= max_burst_span_seconds)
    """
    if job_id:
        job_manager.update(job_id, message="Loading photo hashes and metadata...")

    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, source_id, sha256, dhash, phash, taken_at, width, height,
                   sharpness_score, curator_score, rating, flag
            FROM photos
            WHERE media_type = 'photo'
            ORDER BY taken_at ASC
            """
        ).fetchall()

    if len(rows) < 2:
        return {"groups_found": 0, "photos_in_groups": 0, "message": "Not enough photos to scan for duplicates."}

    ids = [r["id"] for r in rows]
    uf = _UnionFind(ids)
    reasons: dict[tuple[str, str], str] = {}

    # Load CLIP embeddings up front so Stage 1 perceptual matches can verify visual agreement
    emb_ids, emb_mat = vision_ai.get_embedding_matrix()
    id_to_eidx: dict[str, int] = (
        {pid: i for i, pid in enumerate(emb_ids)} if emb_mat is not None and len(emb_ids) > 0 else {}
    )

    # 1. Exact SHA-256 matches
    by_sha: dict[str, list[str]] = defaultdict(list)
    for r in rows:
        if r["sha256"]:
            by_sha[r["sha256"]].append(r["id"])
    for sha_ids in by_sha.values():
        if len(sha_ids) > 1:
            base = sha_ids[0]
            for other in sha_ids[1:]:
                uf.union(base, other)
                reasons[(base, other)] = "exact"

    # 2. Strict dual perceptual hash matching (BOTH dHash and pHash + optional CLIP cross-check)
    if job_id:
        job_manager.update(job_id, progress=0.25, message="Comparing perceptual hashes...")

    valid_hash_ids: list[str] = []
    dhashes: list[int] = []
    phashes: list[int] = []
    valid_eidxs: list[int] = []
    for r in rows:
        dh = _hex_to_u64(r["dhash"])
        ph = _hex_to_u64(r["phash"])
        if dh is not None and ph is not None and _is_informative_hash(dh) and _is_informative_hash(ph):
            valid_hash_ids.append(r["id"])
            dhashes.append(dh)
            phashes.append(ph)
            valid_eidxs.append(id_to_eidx.get(r["id"], -1))

    combined_cap = max(hash_threshold, int(round(hash_threshold * 1.5)))
    if len(valid_hash_ids) > 1:
        dh_arr = np.array(dhashes, dtype=np.uint64)
        ph_arr = np.array(phashes, dtype=np.uint64)
        n = len(valid_hash_ids)
        for i in range(n - 1):
            xor_d = np.bitwise_xor(dh_arr[i], dh_arr[i + 1 :]).view(np.uint8).reshape(-1, 8)
            dist_d = _POPCOUNT_LUT[xor_d].sum(axis=1)
            cand = np.where(dist_d <= hash_threshold)[0]
            if cand.size == 0:
                continue
            xor_p = np.bitwise_xor(ph_arr[i], ph_arr[i + 1 + cand]).view(np.uint8).reshape(-1, 8)
            dist_p = _POPCOUNT_LUT[xor_p].sum(axis=1)
            matches = cand[(dist_p <= hash_threshold) & ((dist_d[cand] + dist_p) <= combined_cap)]
            if matches.size == 0:
                continue
            ei = valid_eidxs[i]
            for off in matches:
                j = i + 1 + int(off)
                ej = valid_eidxs[j]
                if emb_mat is not None and ei >= 0 and ej >= 0:
                    if float(emb_mat[ei] @ emb_mat[ej]) < 0.92:
                        continue
                uf.union(valid_hash_ids[i], valid_hash_ids[j])
                reasons[(valid_hash_ids[i], valid_hash_ids[j])] = "perceptual"

    # Gather Stage 1 duplicate cores
    core_map: dict[str, list[Any]] = defaultdict(list)
    for r in rows:
        core_map[uf.find(r["id"])].append(r)
    core_list: list[list[Any]] = list(core_map.values())
    n_cores = len(core_list)

    # 3. Cohesive CLIP Burst Clustering over Duplicate Cores (no single-linkage chaining)
    final_core_groups: list[list[int]] = [[ci] for ci in range(n_cores)]
    if emb_mat is not None and len(id_to_eidx) > 1 and n_cores > 1:
        if job_id:
            job_manager.update(job_id, progress=0.55, message="Clustering cohesive camera bursts via CLIP...")

        dim = emb_mat.shape[1]
        core_embs = np.zeros((n_cores, dim), dtype=np.float32)
        core_has_emb = np.zeros(n_cores, dtype=bool)
        core_ts_by_src: list[dict[str, tuple[float, float]]] = []

        for ci, members in enumerate(core_list):
            eidxs = [id_to_eidx[m["id"]] for m in members if m["id"] in id_to_eidx]
            if eidxs:
                vec = emb_mat[eidxs].mean(axis=0)
                norm = float(np.linalg.norm(vec))
                if norm > 0.0:
                    core_embs[ci] = vec / norm
                    core_has_emb[ci] = True
            ts_by_src: dict[str, list[float]] = defaultdict(list)
            for m in members:
                ts = _parse_ts(m["taken_at"])
                if ts is not None:
                    ts_by_src[m["source_id"]].append(ts)
            core_ts_by_src.append({s: (min(v), max(v)) for s, v in ts_by_src.items()})

        valid_ci = np.where(core_has_emb)[0]
        if valid_ci.size > 1:
            valid_embs = core_embs[valid_ci]
            burst_edges: list[tuple[float, int, int]] = []
            chunk = 512
            m = int(valid_ci.size)
            for s in range(0, m, chunk):
                e = min(m, s + chunk)
                sims = valid_embs[s:e] @ valid_embs.T
                for local_i in range(e - s):
                    gi = s + local_i
                    ci = int(valid_ci[gi])
                    hi = np.where(sims[local_i, gi + 1 :] >= clip_burst_threshold)[0]
                    if hi.size == 0:
                        continue
                    tmap_i = core_ts_by_src[ci]
                    if not tmap_i:
                        continue
                    for off in hi:
                        gj = gi + 1 + int(off)
                        cj = int(valid_ci[gj])
                        tmap_j = core_ts_by_src[cj]
                        if not tmap_j:
                            continue
                        close_in_time = False
                        for src, (lo_i, hi_i) in tmap_i.items():
                            if src in tmap_j:
                                lo_j, hi_j = tmap_j[src]
                                gap = max(0.0, max(lo_i, lo_j) - min(hi_i, hi_j))
                                if gap <= burst_window_seconds:
                                    close_in_time = True
                                    break
                        if close_in_time:
                            burst_edges.append((float(sims[local_i, gj]), ci, cj))

            # Merge strongest visual matches first while enforcing complete-linkage cohesion & span cap
            burst_edges.sort(key=lambda x: x[0], reverse=True)
            min_pair_sim = max(0.84, clip_burst_threshold - 0.05)

            cluster_of: dict[int, int] = {ci: ci for ci in range(n_cores)}
            clusters_cores: dict[int, list[int]] = {ci: [ci] for ci in range(n_cores)}
            cluster_ts: dict[int, dict[str, tuple[float, float]]] = {
                ci: dict(core_ts_by_src[ci]) for ci in range(n_cores)
            }

            for _sim, ci, cj in burst_edges:
                ra, rb = cluster_of[ci], cluster_of[cj]
                if ra == rb:
                    continue
                ma, mb = clusters_cores[ra], clusters_cores[rb]
                ta, tb = cluster_ts[ra], cluster_ts[rb]

                # Guard 1: Bounded time span per source (prevents chaining across hours)
                span_ok = True
                for src in ta.keys() & tb.keys():
                    new_lo = min(ta[src][0], tb[src][0])
                    new_hi = max(ta[src][1], tb[src][1])
                    if new_hi - new_lo > max_burst_span_seconds:
                        span_ok = False
                        break
                if not span_ok:
                    continue

                # Guard 2: Complete-linkage visual cohesion floor across all merged cores
                cross_sims = core_embs[ma] @ core_embs[mb].T
                if float(cross_sims.min()) < min_pair_sim:
                    continue

                # Merge smaller into larger
                if len(ma) < len(mb):
                    ra, rb = rb, ra
                    ma, mb = mb, ma
                    ta, tb = tb, ta
                for core_idx in mb:
                    cluster_of[core_idx] = ra
                ma.extend(mb)
                for src, (lo, hi) in tb.items():
                    if src in ta:
                        ta[src] = (min(ta[src][0], lo), max(ta[src][1], hi))
                    else:
                        ta[src] = (lo, hi)
                del clusters_cores[rb]
                del cluster_ts[rb]

                # Record burst reason for the merged pair
                reasons.setdefault((core_list[ci][0]["id"], core_list[cj][0]["id"]), "burst_clip")

            final_core_groups = list(clusters_cores.values())

    # Expand core groups to photo ID lists of size >= 2
    dup_clusters: list[list[str]] = []
    for core_idxs in final_core_groups:
        members = [m["id"] for ci in core_idxs for m in core_list[ci]]
        if len(members) >= 2:
            dup_clusters.append(members)

    row_by_id = {r["id"]: r for r in rows}
    now = utc_now_iso()

    if job_id:
        job_manager.update(job_id, progress=0.85, message=f"Saving {len(dup_clusters)} duplicate & burst clusters...")

    with db_session(write=True) as conn:
        conn.execute("UPDATE photos SET dup_group_id = NULL, is_dup_best = 0")
        conn.execute("DELETE FROM duplicate_groups")

        total_in_groups = 0
        for members in dup_clusters:
            # Rank members: prefer non-rejected, higher curator_score, higher sharpness, larger pixel area
            def rank_key(pid: str) -> tuple:
                r = row_by_id[pid]
                not_rej = 0 if r["flag"] == "reject" else 1
                is_pick = 1 if r["flag"] == "pick" else 0
                cur = float(r["curator_score"] or 0.0)
                shp = float(r["sharpness_score"] or 0.0)
                area = int((r["width"] or 0) * (r["height"] or 0))
                return (not_rej, is_pick, round(cur, 1), round(shp, 1), area)

            ranked = sorted(members, key=rank_key, reverse=True)
            best_id = ranked[0]
            gid = f"dup_{uuid.uuid4().hex[:10]}"

            # Infer primary reason
            reason = "perceptual"
            member_set = set(members)
            for (a, b), rsn in reasons.items():
                if a in member_set and b in member_set:
                    if rsn == "exact":
                        reason = "exact"
                        break
                    elif rsn == "burst_clip":
                        reason = "burst_clip"

            # Mark resolved if user already picked one and rejected the rest
            flags = [row_by_id[p]["flag"] for p in members]
            resolved = 1 if (flags.count("pick") >= 1 and flags.count("none") == 0) else 0

            conn.execute(
                """
                INSERT INTO duplicate_groups (id, reason, recommended_photo_id, photo_count, resolved, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (gid, reason, best_id, len(members), resolved, now),
            )
            for pid in members:
                conn.execute(
                    "UPDATE photos SET dup_group_id = ?, is_dup_best = ? WHERE id = ?",
                    (gid, 1 if pid == best_id else 0, pid),
                )
            total_in_groups += len(members)

    return {
        "groups_found": len(dup_clusters),
        "photos_in_groups": total_in_groups,
        "message": f"Found {len(dup_clusters)} duplicate & burst stacks ({total_in_groups} photos).",
    }
