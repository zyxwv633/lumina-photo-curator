from __future__ import annotations

import json
import os
import zipfile
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFilter


def _make_sharp_image(path: Path, seed: int = 0) -> None:
    rng = np.random.default_rng(seed)
    img = Image.new("RGB", (640, 480), (30, 50, 80))
    draw = ImageDraw.Draw(img)
    for i in range(0, 640, 24):
        draw.line([(i, 0), (i, 480)], fill=(235, 220, 190), width=2)
    for j in range(0, 480, 24):
        draw.line([(0, j), (640, j)], fill=(200, 140, 90), width=2)
    for _ in range(40):
        x0, y0 = int(rng.integers(20, 580)), int(rng.integers(20, 420))
        col = tuple(int(c) for c in rng.integers(40, 245, size=3))
        draw.rectangle([x0, y0, x0 + 36, y0 + 36], fill=col, outline=(255, 255, 255))
    img.save(path, "JPEG", quality=92)


def _make_blurry_copy(src: Path, dst: Path) -> None:
    with Image.open(src) as im:
        blurred = im.filter(ImageFilter.GaussianBlur(radius=9))
        blurred.save(dst, "JPEG", quality=85)


def test_quality_sharp_vs_blurry(tmp_path: Path):
    from app.services.quality import compute_quality_and_hashes

    sharp_p = tmp_path / "sharp.jpg"
    blur_p = tmp_path / "blur.jpg"
    _make_sharp_image(sharp_p, seed=1)
    _make_blurry_copy(sharp_p, blur_p)

    with Image.open(sharp_p) as s_im, Image.open(blur_p) as b_im:
        qm_s = compute_quality_and_hashes(s_im)
        qm_b = compute_quality_and_hashes(b_im)

    assert qm_s.sharpness_score > qm_b.sharpness_score + 30
    assert not qm_s.is_blurry
    assert qm_b.is_blurry


def test_takeout_sidecar_resolution(tmp_path: Path):
    from app.services.ingest import find_takeout_sidecar, parse_takeout_sidecar

    # Case 1: 2024-2026 supplemental-metadata.json format
    p1 = tmp_path / "IMG_1001.JPG"
    p1.write_bytes(b"fake")
    s1 = tmp_path / "IMG_1001.JPG.supplemental-metadata.json"
    s1.write_text(
        json.dumps({
            "title": "Sunset Over Yosemite",
            "description": "Shot on golden hour hike",
            "photoTakenTime": {"timestamp": "1715000000"},
            "geoDataExif": {"latitude": 37.7456, "longitude": -119.5936},
            "favorited": True,
            "people": [{"name": "Alex"}],
        }),
        encoding="utf-8",
    )
    found1 = find_takeout_sidecar(p1)
    assert found1 == s1
    meta1 = parse_takeout_sidecar(found1)
    assert meta1["title"] == "Sunset Over Yosemite"
    assert meta1["caption"] == "Shot on golden hour hike"
    assert meta1["favorited"] is True
    assert meta1["lat"] == 37.7456
    assert meta1["tags"] == ["Alex"]
    assert meta1["taken_at"].startswith("2024-05-")

    # Case 2: numbered duplicate IMG_2002(1).jpg -> IMG_2002.jpg(1).json
    p2 = tmp_path / "IMG_2002(1).jpg"
    p2.write_bytes(b"fake")
    s2 = tmp_path / "IMG_2002.jpg(1).json"
    s2.write_text(json.dumps({"title": "Numbered Shot"}), encoding="utf-8")
    assert find_takeout_sidecar(p2) == s2


def test_end_to_end_takeout_dedup_triage_and_export(tmp_path: Path, monkeypatch):
    # Point backend data dir to isolated temp folder
    data_dir = tmp_path / "data"
    monkeypatch.setenv("LUMINA_DATA_DIR", str(data_dir))

    # Reload config/db modules so paths bind to temp dir
    import importlib
    import app.config as cfg
    import app.db as db_mod
    import app.services.thumbnails as thm
    import app.services.exporter as exp
    import app.services.ingest as ing
    import app.services.dedup as dedup

    importlib.reload(cfg)
    importlib.reload(db_mod)
    importlib.reload(thm)
    importlib.reload(exp)
    importlib.reload(ing)
    importlib.reload(dedup)
    db_mod.init_db()

    # Build mock Google Takeout directory with album, sidecars, sharp + blurry near-duplicate
    takeout_root = tmp_path / "Takeout" / "Google Photos"
    album_dir = takeout_root / "Banff Trip"
    album_dir.mkdir(parents=True)

    p_sharp = album_dir / "IMG_0001.jpg"
    p_blur = album_dir / "IMG_0002.jpg"
    p_distinct = album_dir / "IMG_0003.jpg"

    _make_sharp_image(p_sharp, seed=42)
    _make_blurry_copy(p_sharp, p_blur)
    # Distinct dark/warm gradient scene
    other = Image.new("RGB", (640, 480), (180, 60, 20))
    ImageDraw.Draw(other).ellipse([120, 80, 520, 400], fill=(250, 220, 90))
    other.save(p_distinct, "JPEG", quality=90)

    (album_dir / "IMG_0001.jpg.supplemental-metadata.json").write_text(
        json.dumps({
            "title": "Lake Louise Sunrise",
            "description": "Crystal reflections",
            "photoTakenTime": {"timestamp": "1720000000"},
            "geoDataExif": {"latitude": 51.4254, "longitude": -116.1773},
            "favorited": True,
        }),
        encoding="utf-8",
    )

    from app.jobs import job_manager, utc_now_iso

    src_id = "src_test_takeout"
    with db_mod.db_session(write=True) as conn:
        conn.execute(
            "INSERT INTO sources (id, type, name, path, photo_count, created_at) VALUES (?, 'takeout', 'Mock Takeout', ?, 0, ?)",
            (src_id, str(takeout_root), utc_now_iso()),
        )

    job = job_manager.create("test", "test")
    res = ing.ingest_google_takeout(job.id, src_id, str(takeout_root))
    assert res["inserted"] == 3

    # Verify favorite imported as picked & album created
    with db_mod.db_session() as conn:
        picked = conn.execute("SELECT * FROM photos WHERE flag = 'pick'").fetchall()
        assert len(picked) == 1
        assert picked[0]["title"] == "Lake Louise Sunrise"
        albums = conn.execute("SELECT * FROM albums").fetchall()
        assert len(albums) == 1 and albums[0]["title"] == "Banff Trip"

    # Verify duplicate clustering groups sharp + blurry copy and picks sharp as recommended!
    dres = dedup.detect_duplicates_and_bursts(hash_threshold=10)
    assert dres["groups_found"] == 1
    with db_mod.db_session() as conn:
        grp = conn.execute("SELECT * FROM duplicate_groups").fetchone()
        rec_photo = conn.execute("SELECT filename FROM photos WHERE id = ?", (grp["recommended_photo_id"],)).fetchone()
        assert rec_photo["filename"] == "IMG_0001.jpg"

    # Create showcase collection and export standalone static website
    with db_mod.db_session(write=True) as conn:
        conn.execute(
            "INSERT INTO collections (id, slug, title, subtitle, theme, created_at, updated_at) VALUES ('col1', 'best-of-banff', 'Best of Banff', 'Mountain highlights', 'editorial-dark', ?, ?)",
            (utc_now_iso(), utc_now_iso()),
        )
        pids = [r["id"] for r in conn.execute("SELECT id FROM photos ORDER BY filename").fetchall()]
        for pos, pid in enumerate(pids):
            conn.execute(
                "INSERT INTO collection_items (collection_id, photo_id, position) VALUES ('col1', ?, ?)",
                (pid, pos),
            )

    exp_res = exp.export_collection_static_site("col1", strip_gps=True, author_name="Sam")
    assert exp_res["photo_count"] == 3
    out_dir = Path(exp_res["output_dir"])
    assert (out_dir / "index.html").exists()
    assert (out_dir / "styles.css").exists()
    assert (out_dir / "gallery.js").exists()
    assert (out_dir / "manifest.json").exists()
    assert Path(exp_res["zip_path"]).exists()

    # Ensure exported WebP has no EXIF/GPS metadata
    first_webp = next((out_dir / "images" / "full").glob("*.webp"))
    with Image.open(first_webp) as wim:
        assert len(wim.getexif()) == 0

    with zipfile.ZipFile(exp_res["zip_path"]) as zf:
        names = zf.namelist()
        assert any(n.endswith("index.html") for n in names)


def test_face_focal_point_and_identity_clustering(tmp_path: Path, monkeypatch):
    data_dir = tmp_path / "face_data"
    monkeypatch.setenv("LUMINA_DATA_DIR", str(data_dir))

    import importlib
    import app.config as cfg
    import app.db as db_mod
    import app.services.faces_ai as faces_mod

    importlib.reload(cfg)
    importlib.reload(db_mod)
    importlib.reload(faces_mod)
    db_mod.init_db()

    # Smart focal point should track an upper-left portrait face
    fx, fy = faces_mod._compute_smart_focal_point([(0.15, 0.12, 0.20, 0.25)])
    assert 0.20 <= fx <= 0.30
    assert 0.18 <= fy <= 0.28

    # Synthetic 512-d ArcFace embeddings: Person A (3 similar faces) vs Person B (2 similar faces)
    rng = np.random.default_rng(7)
    base_a = rng.standard_normal(512).astype(np.float32)
    base_a /= np.linalg.norm(base_a)
    base_b = rng.standard_normal(512).astype(np.float32)
    base_b /= np.linalg.norm(base_b)

    def jitter(v: np.ndarray, angle_noise: float = 0.25) -> bytes:
        noise = rng.standard_normal(512).astype(np.float32)
        noise /= np.linalg.norm(noise)
        n = v + noise * angle_noise
        n /= np.linalg.norm(n)
        return n.astype(np.float16).tobytes()

    from app.jobs import utc_now_iso
    now = utc_now_iso()
    with db_mod.db_session(write=True) as conn:
        conn.execute(
            "INSERT INTO sources (id, type, name, path, photo_count, created_at) VALUES ('s1', 'local_folder', 'Test', '/tmp', 5, ?)",
            (now,),
        )
        for i in range(5):
            conn.execute(
                """
                INSERT INTO photos (id, source_id, file_path, filename, created_at, updated_at)
                VALUES (?, 's1', ?, ?, ?, ?)
                """,
                (f"p{i}", f"/tmp/p{i}.jpg", f"p{i}.jpg", now, now),
            )
        for i in range(3):
            conn.execute(
                """
                INSERT INTO faces (id, photo_id, bbox_x, bbox_y, bbox_w, bbox_h, det_score, face_sharpness, embedding_f16, dim, confirmed, dismissed, created_at)
                VALUES (?, ?, 0.2, 0.2, 0.2, 0.2, 0.95, 80.0, ?, 512, 0, 0, ?)
                """,
                (f"fa{i}", f"p{i}", jitter(base_a), now),
            )
        for i in range(2):
            conn.execute(
                """
                INSERT INTO faces (id, photo_id, bbox_x, bbox_y, bbox_w, bbox_h, det_score, face_sharpness, embedding_f16, dim, confirmed, dismissed, created_at)
                VALUES (?, ?, 0.5, 0.2, 0.2, 0.2, 0.92, 75.0, ?, 512, 0, 0, ?)
                """,
                (f"fb{i}", f"p{i+3}", jitter(base_b), now),
            )

    engine = faces_mod.FaceAIEngine()
    stats = engine.cluster_faces()
    assert stats["people_count"] == 2
    assert stats["clustered_faces"] == 5

    # Name Person A and verify reclustering preserves the confirmed name and attaches a 4th similar face
    with db_mod.db_session(write=True) as conn:
        person_a = conn.execute("SELECT id FROM people WHERE face_count = 3").fetchone()["id"]
        conn.execute("UPDATE people SET name = 'Alex' WHERE id = ?", (person_a,))
        conn.execute("UPDATE faces SET confirmed = 1 WHERE person_id = ?", (person_a,))
        conn.execute(
            "INSERT INTO photos (id, source_id, file_path, filename, created_at, updated_at) VALUES ('p5', 's1', '/tmp/p5.jpg', 'p5.jpg', ?, ?)",
            (now, now),
        )
        conn.execute(
            """
            INSERT INTO faces (id, photo_id, bbox_x, bbox_y, bbox_w, bbox_h, det_score, face_sharpness, embedding_f16, dim, confirmed, dismissed, created_at)
            VALUES ('fa3', 'p5', 0.2, 0.2, 0.2, 0.2, 0.94, 82.0, ?, 512, 0, 0, ?)
            """,
            (jitter(base_a), now),
        )

    stats2 = engine.cluster_faces()
    assert stats2["people_count"] == 2
    with db_mod.db_session() as conn:
        alex = conn.execute("SELECT * FROM people WHERE name = 'Alex'").fetchone()
        assert alex is not None
        assert alex["face_count"] == 4


def test_dedup_prevents_dhash_collision_and_transitive_chaining(tmp_path: Path, monkeypatch):
    data_dir = tmp_path / "dedup_data"
    monkeypatch.setenv("LUMINA_DATA_DIR", str(data_dir))

    import importlib
    import app.config as cfg
    import app.db as db_mod
    import app.services.vision_ai as vai
    import app.services.dedup as dedup

    importlib.reload(cfg)
    importlib.reload(db_mod)
    importlib.reload(vai)
    importlib.reload(dedup)
    db_mod.init_db()

    from app.jobs import utc_now_iso
    now = utc_now_iso()

    # 1) Two unrelated photos sharing a horizontal gradient dHash (f0f0f0f0f0f0f0f0)
    #    but completely different pHash -> must NOT cluster.
    # 2) Two pitch-black photos (dHash 0000000000000000, pHash 8000000000000000) -> must NOT cluster.
    # 3) A 6-photo CLIP drift chain (each neighbor cos ~0.95, 10s apart, endpoints cos ~0.60)
    #    -> complete-linkage floor must split the chain rather than collapsing all 6 into one group.
    with db_mod.db_session(write=True) as conn:
        conn.execute(
            "INSERT INTO sources (id, type, name, path, photo_count, created_at) VALUES ('s1', 'local_folder', 'Test', '/tmp', 10, ?)",
            (now,),
        )
        rows = [
            ("grad1", "grad1.jpg", "2020-01-01T10:00:00", "f0f0f0f0f0f0f0f0", "956a3e6b3c947a90"),
            ("grad2", "grad2.jpg", "2024-06-01T10:00:00", "f0f0f0f0f0f0f0f0", "c03d3f837b54344e"),
            ("blk1", "blk1.jpg", "2021-01-01T10:00:00", "0000000000000000", "8000000000000000"),
            ("blk2", "blk2.jpg", "2023-01-01T10:00:00", "0000000000000000", "8000000000000000"),
        ]
        for idx in range(6):
            rows.append((f"ch{idx}", f"ch{idx}.jpg", f"2025-01-01T12:00:{idx * 10:02d}", f"{idx + 1:016x}", f"{idx + 100:016x}"))

        for pid, fn, taken, dh, ph in rows:
            conn.execute(
                """
                INSERT INTO photos (id, source_id, file_path, filename, media_type, taken_at, dhash, phash, created_at, updated_at)
                VALUES (?, 's1', ?, ?, 'photo', ?, ?, ?, ?, ?)
                """,
                (pid, f"/tmp/{fn}", fn, taken, dh, ph, now, now),
            )

        # Build synthetic 512-d unit vectors for ch0..ch5 drifting 18 deg per step (cos(18)=0.951, cos(90)=0.0)
        angles = [np.deg2rad(i * 18.0) for i in range(6)]
        for idx, ang in enumerate(angles):
            vec = np.zeros(512, dtype=np.float32)
            vec[0] = float(np.cos(ang))
            vec[1] = float(np.sin(ang))
            conn.execute(
                "INSERT INTO photo_embeddings (photo_id, model_name, dim, vector_f16, updated_at) VALUES (?, 'test', 512, ?, ?)",
                (f"ch{idx}", vec.astype(np.float16).tobytes(), now),
            )

    dedup.detect_duplicates_and_bursts(hash_threshold=8, clip_burst_threshold=0.92)

    with db_mod.db_session() as conn:
        for pid in ("grad1", "grad2", "blk1", "blk2"):
            row = conn.execute("SELECT dup_group_id FROM photos WHERE id = ?", (pid,)).fetchone()
            assert row["dup_group_id"] is None, f"{pid} should not be clustered"

        groups = conn.execute("SELECT id, photo_count FROM duplicate_groups").fetchall()
        assert len(groups) >= 2, "Drifting chain should split into cohesive sub-bursts"
        assert all(g["photo_count"] <= 3 for g in groups), f"Chain collapsed into oversized group: {[dict(g) for g in groups]}"


