from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from ..db import db_session
from ..jobs import job_manager, utc_now_iso
from .quality import compute_initial_curator_score
from .thumbnails import ensure_thumb

MODEL_NAME = "ViT-B-32"
PRETRAINED = "laion2b_s34b_b79k"

POSITIVE_AESTHETIC_PROMPTS = [
    "an award-winning photograph with stunning lighting and composition",
    "a crisp, visually compelling professional photograph",
    "a memorable candid photograph with beautiful color, depth, and emotion",
    "a breathtaking landscape, architecture, or portrait photograph",
]

NEGATIVE_AESTHETIC_PROMPTS = [
    "a blurry out-of-focus accidental snapshot",
    "a cluttered messy photo with bad framing and poor lighting",
    "a computer screenshot, receipt, document, or blank dark frame",
    "a dull washed-out low-quality snapshot",
]


class VisionAIEngine:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._model = None
        self._preprocess = None
        self._tokenizer = None
        self._device: str = "cpu"
        self._pos_vec: np.ndarray | None = None
        self._neg_vec: np.ndarray | None = None

        # In-memory search index
        self._index_lock = threading.RLock()
        self._photo_ids: list[str] = []
        self._matrix: np.ndarray | None = None  # shape (N, D), float32 L2-normalized

    def get_device_info(self) -> dict[str, Any]:
        import torch

        mps_ok = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
        cuda_ok = bool(torch.cuda.is_available())
        device = "mps" if mps_ok else ("cuda" if cuda_ok else "cpu")
        with db_session() as conn:
            total = conn.execute("SELECT COUNT(*) FROM photos").fetchone()[0]
            indexed = conn.execute("SELECT COUNT(*) FROM photo_embeddings").fetchone()[0]
        return {
            "model": f"{MODEL_NAME} ({PRETRAINED})",
            "device": device,
            "mps_available": mps_ok,
            "model_loaded": self._model is not None,
            "total_photos": total,
            "indexed_photos": indexed,
        }

    def _ensure_model(self) -> None:
        if self._model is not None:
            return
        with self._lock:
            if self._model is not None:
                return
            import open_clip
            import torch

            if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
                self._device = "mps"
            elif torch.cuda.is_available():
                self._device = "cuda"
            else:
                self._device = "cpu"

            model, _, preprocess = open_clip.create_model_and_transforms(
                MODEL_NAME, pretrained=PRETRAINED
            )
            model.eval()
            model.to(self._device)
            tokenizer = open_clip.get_tokenizer(MODEL_NAME)

            self._model = model
            self._preprocess = preprocess
            self._tokenizer = tokenizer

            # Pre-encode aesthetic anchor prompts once
            pos_embs = self._encode_texts_internal(POSITIVE_AESTHETIC_PROMPTS)
            neg_embs = self._encode_texts_internal(NEGATIVE_AESTHETIC_PROMPTS)
            pos_mean = pos_embs.mean(axis=0)
            neg_mean = neg_embs.mean(axis=0)
            self._pos_vec = pos_mean / (np.linalg.norm(pos_mean) + 1e-8)
            self._neg_vec = neg_mean / (np.linalg.norm(neg_mean) + 1e-8)

    def _encode_texts_internal(self, texts: list[str]) -> np.ndarray:
        import torch

        tokens = self._tokenizer(texts).to(self._device)
        with torch.no_grad():
            feats = self._model.encode_text(tokens)
            feats = feats / feats.norm(dim=-1, keepdim=True)
        return feats.detach().cpu().numpy().astype(np.float32)

    def encode_text(self, query: str) -> np.ndarray:
        self._ensure_model()
        return self._encode_texts_internal([query])[0]

    def _compute_aesthetic_scores(self, embeddings: np.ndarray) -> np.ndarray:
        assert self._pos_vec is not None and self._neg_vec is not None
        pos_sim = embeddings @ self._pos_vec
        neg_sim = embeddings @ self._neg_vec
        margin = pos_sim - neg_sim  # typically around -0.06 to +0.10
        # Calibrate smoothly to 0..100 (centered around 62 when margin ~= 0.02)
        scaled = 1.0 / (1.0 + np.exp(-26.0 * (margin - 0.015)))
        return np.clip(np.round(scaled * 100.0, 1), 1.0, 99.5)

    def reload_index(self) -> int:
        with db_session() as conn:
            rows = conn.execute(
                "SELECT photo_id, dim, vector_f16 FROM photo_embeddings ORDER BY photo_id"
            ).fetchall()

        with self._index_lock:
            if not rows:
                self._photo_ids = []
                self._matrix = None
                return 0
            ids: list[str] = []
            vecs: list[np.ndarray] = []
            for r in rows:
                v = np.frombuffer(r["vector_f16"], dtype=np.float16).astype(np.float32)
                if v.shape[0] == r["dim"]:
                    ids.append(r["photo_id"])
                    vecs.append(v)
            if vecs:
                mat = np.vstack(vecs)
                norms = np.linalg.norm(mat, axis=1, keepdims=True) + 1e-8
                self._matrix = mat / norms
                self._photo_ids = ids
            else:
                self._photo_ids = []
                self._matrix = None
            return len(self._photo_ids)

    def _ensure_index_loaded(self) -> bool:
        with self._index_lock:
            if self._matrix is not None and len(self._photo_ids) > 0:
                return True
        return self.reload_index() > 0

    def index_library(self, job_id: str, force: bool = False) -> dict[str, Any]:
        import torch

        job_manager.update(job_id, message="Loading OpenCLIP model on Apple Silicon GPU...")
        self._ensure_model()

        with db_session() as conn:
            if force:
                rows = conn.execute(
                    """
                    SELECT id, file_path, media_type, sharpness_score, technical_score
                    FROM photos
                    ORDER BY taken_at DESC
                    """
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT p.id, p.file_path, p.media_type, p.sharpness_score, p.technical_score
                    FROM photos p
                    LEFT JOIN photo_embeddings e ON e.photo_id = p.id
                    WHERE e.photo_id IS NULL
                    ORDER BY p.taken_at DESC
                    """
                ).fetchall()

        total = len(rows)
        if total == 0:
            count = self.reload_index()
            return {"indexed": 0, "total_indexed": count, "device": self._device, "message": "All photos are already AI-indexed."}

        job_manager.update(
            job_id,
            total=total,
            processed=0,
            message=f"Encoding {total} photos with OpenCLIP on {self._device.upper()}...",
        )

        batch_size = 64 if self._device in ("mps", "cuda") else 32
        indexed_now = 0
        now = utc_now_iso()

        for start in range(0, total, batch_size):
            chunk = rows[start : start + batch_size]
            tensors = []
            valid_rows = []

            for r in chunk:
                tpath = ensure_thumb(r["id"], Path(r["file_path"]), media_type=r["media_type"])
                if not tpath or not tpath.exists():
                    continue
                try:
                    with Image.open(tpath) as im:
                        tensors.append(self._preprocess(im.convert("RGB")))
                        valid_rows.append(r)
                except Exception:
                    continue

            if tensors:
                batch_t = torch.stack(tensors).to(self._device)
                with torch.no_grad():
                    feats = self._model.encode_image(batch_t)
                    feats = feats / feats.norm(dim=-1, keepdim=True)
                embs = feats.detach().cpu().numpy().astype(np.float32)
                aesthetics = self._compute_aesthetic_scores(embs)

                with db_session(write=True) as conn:
                    for row, vec, aes in zip(valid_rows, embs, aesthetics):
                        vec_f16 = vec.astype(np.float16).tobytes()
                        conn.execute(
                            """
                            INSERT INTO photo_embeddings (photo_id, model_name, dim, vector_f16, updated_at)
                            VALUES (?, ?, ?, ?, ?)
                            ON CONFLICT(photo_id) DO UPDATE SET
                                model_name = excluded.model_name,
                                dim = excluded.dim,
                                vector_f16 = excluded.vector_f16,
                                updated_at = excluded.updated_at
                            """,
                            (row["id"], MODEL_NAME, int(vec.shape[0]), vec_f16, now),
                        )
                        sharp = row["sharpness_score"] if row["sharpness_score"] is not None else 55.0
                        tech = row["technical_score"] if row["technical_score"] is not None else 55.0
                        aes_rounded = round(float(aes), 1)
                        curator = compute_initial_curator_score(float(sharp), float(tech), aes_rounded)
                        conn.execute(
                            """
                            UPDATE photos
                            SET aesthetic_score = ?, curator_score = ?, ai_indexed = 1, updated_at = ?
                            WHERE id = ?
                            """,
                            (aes_rounded, curator, now, row["id"]),
                        )
                indexed_now += len(valid_rows)

            done = min(total, start + batch_size)
            job_manager.update(
                job_id,
                processed=done,
                total=total,
                message=f"AI-indexed {done}/{total} photos on {self._device.upper()}...",
            )

        total_indexed = self.reload_index()
        return {
            "indexed": indexed_now,
            "total_indexed": total_indexed,
            "device": self._device,
            "message": f"AI-indexed {indexed_now} photos on {self._device.upper()} ({total_indexed} total searchable).",
        }

    def semantic_search(self, query: str, top_k: int = 200, min_score: float = 0.19) -> list[tuple[str, float]]:
        if not self._ensure_index_loaded():
            return []
        q_vec = self.encode_text(query)
        with self._index_lock:
            if self._matrix is None or not self._photo_ids:
                return []
            sims = self._matrix @ q_vec
            order = np.argsort(-sims)
            results: list[tuple[str, float]] = []
            for idx in order[:top_k]:
                score = float(sims[idx])
                if score < min_score and len(results) >= 12:
                    break
                results.append((self._photo_ids[idx], round(score, 4)))
            return results

    def find_similar(self, photo_id: str, top_k: int = 24) -> list[tuple[str, float]]:
        if not self._ensure_index_loaded():
            return []
        with self._index_lock:
            if self._matrix is None or photo_id not in self._photo_ids:
                return []
            idx = self._photo_ids.index(photo_id)
            target = self._matrix[idx]
            sims = self._matrix @ target
            order = np.argsort(-sims)
            out: list[tuple[str, float]] = []
            for i in order:
                pid = self._photo_ids[i]
                if pid == photo_id:
                    continue
                out.append((pid, round(float(sims[i]), 4)))
                if len(out) >= top_k:
                    break
            return out

    def get_embedding_matrix(self) -> tuple[list[str], np.ndarray | None]:
        self._ensure_index_loaded()
        with self._index_lock:
            if self._matrix is None:
                return [], None
            return list(self._photo_ids), self._matrix.copy()


vision_ai = VisionAIEngine()
