from __future__ import annotations

import math
from dataclasses import dataclass

import imagehash
import numpy as np
from PIL import Image


@dataclass
class QualityMetrics:
    sharpness_score: float   # 0..100
    technical_score: float   # 0..100
    is_blurry: bool
    dhash: str
    phash: str


def compute_quality_and_hashes(img: Image.Image) -> QualityMetrics:
    """
    Fast deterministic photo quality heuristics + perceptual hashes.
    Runs in ~3-8ms per 440px thumbnail image.
    """
    rgb = img.convert("RGB")
    # Resize to consistent reference scale (~384px long edge) for fair Laplacian comparison
    work = rgb.copy()
    work.thumbnail((384, 384), Image.Resampling.BILINEAR)

    arr = np.asarray(work, dtype=np.float32)
    # Luminance (Rec. 709)
    gray = 0.2126 * arr[:, :, 0] + 0.7152 * arr[:, :, 1] + 0.0722 * arr[:, :, 2]

    # 1. Sharpness via discrete 2D Laplacian variance (4-neighbor kernel)
    # Center-weighted so crisp subjects with shallow bokeh aren't unfairly penalized!
    h, w = gray.shape
    if h >= 6 and w >= 6:
        lap = (
            -4.0 * gray[1:-1, 1:-1]
            + gray[:-2, 1:-1]
            + gray[2:, 1:-1]
            + gray[1:-1, :-2]
            + gray[1:-1, 2:]
        )
        full_var = float(np.var(lap))
        # Also evaluate central 60% crop (protects portraits / shallow DOF shots)
        cy0, cy1 = int(h * 0.2), max(int(h * 0.8), int(h * 0.2) + 3)
        cx0, cx1 = int(w * 0.2), max(int(w * 0.8), int(w * 0.2) + 3)
        center_lap = lap[cy0:cy1, cx0:cx1]
        center_var = float(np.var(center_lap)) if center_lap.size > 0 else full_var
        eff_var = max(full_var, center_var * 0.95)
    else:
        eff_var = 0.0

    # Map log variance into 0..100 (typical blurry ~5-40, decent ~120-500, crisp ~600-3500+)
    sharpness = max(0.0, min(100.0, (math.log1p(eff_var) - 2.2) / (8.4 - 2.2) * 100.0))
    is_blurry = sharpness < 32.0

    # 2. Exposure, Dynamic Range & Saturation Balance (0..100)
    p5, p50, p95 = np.percentile(gray, [5, 50, 95])
    dyn_range = float(p95 - p5)  # ideal ~140..235
    dyn_score = max(0.0, min(100.0, (dyn_range / 200.0) * 100.0))

    # Exposure penalty for severely under- or over-exposed frames
    clip_dark = float(np.mean(gray < 10.0))
    clip_bright = float(np.mean(gray > 246.0))
    clip_penalty = min(45.0, max(0.0, (clip_dark - 0.18) * 90.0) + max(0.0, (clip_bright - 0.18) * 90.0))
    mid_penalty = min(30.0, abs(float(p50) - 122.0) * 0.22)

    # Subtle color richness check (won't penalize B&W heavily, just rewards clean dynamic contrast)
    c_max = np.max(arr, axis=2)
    c_min = np.min(arr, axis=2)
    sat = np.where(c_max > 1.0, (c_max - c_min) / (c_max + 1e-5), 0.0)
    mean_sat = float(np.mean(sat))
    sat_bonus = 10.0 if 0.12 <= mean_sat <= 0.65 else 4.0

    technical = max(0.0, min(100.0, dyn_score * 0.72 + sat_bonus + 18.0 - clip_penalty - mid_penalty))

    # 3. Perceptual Hashes (64-bit hex strings)
    dhash_str = str(imagehash.dhash(work, hash_size=8))
    phash_str = str(imagehash.phash(work, hash_size=8))

    return QualityMetrics(
        sharpness_score=round(sharpness, 1),
        technical_score=round(technical, 1),
        is_blurry=is_blurry,
        dhash=dhash_str,
        phash=phash_str,
    )


def compute_initial_curator_score(sharpness: float, technical: float, aesthetic: float | None = None) -> float:
    if aesthetic is not None:
        return round(max(0.0, min(100.0, 0.55 * aesthetic + 0.30 * sharpness + 0.15 * technical)), 1)
    return round(max(0.0, min(100.0, 0.62 * sharpness + 0.38 * technical)), 1)
