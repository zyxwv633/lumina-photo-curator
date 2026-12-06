from __future__ import annotations

import html
import json
import re
import shutil
import zipfile
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except Exception:
    pass

from ..config import EXPORTS_DIR, ensure_data_dirs
from ..db import db_session
from ..jobs import utc_now_iso


def slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    return s or "showcase"


def _export_webp(src: Path, dest: Path, max_dim: int, quality: int, strip_metadata: bool, rotation: int = 0) -> tuple[int, int]:
    with Image.open(src) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        rot = int(rotation or 0) % 360
        if rot in (90, 180, 270):
            im = im.rotate(-rot, expand=True)
        im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
        w, h = im.size
        # Creating a clean RGB copy guarantees zero EXIF / GPS leakage when strip_metadata is True
        if strip_metadata:
            clean = Image.new("RGB", im.size)
            clean.paste(im)
            clean.save(dest, "WEBP", quality=quality, method=5)
        else:
            im.save(dest, "WEBP", quality=quality, method=5)
        return w, h


def _format_exif_caption(photo: dict[str, Any]) -> str:
    parts: list[str] = []
    if photo.get("camera_model"):
        parts.append(photo["camera_model"])
    exif = photo.get("exif") or {}
    if exif.get("FocalLength"):
        parts.append(f"{round(float(exif['FocalLength']))}mm")
    if exif.get("FNumber"):
        parts.append(f"f/{exif['FNumber']}")
    if exif.get("ExposureTime"):
        et = float(exif["ExposureTime"])
        parts.append(f"1/{round(1/et)}s" if 0 < et < 1 else f"{et:.1f}s")
    iso = exif.get("ISOSpeedRatings") or exif.get("PhotographicSensitivity")
    if iso:
        parts.append(f"ISO {iso}")
    if photo.get("taken_at"):
        parts.append(str(photo["taken_at"])[:10])
    return " · ".join(parts)


STATIC_CSS = """
:root {
  --bg: #0b0c0f;
  --surface: #14161b;
  --text: #f4f4f5;
  --muted: #9ca3af;
  --accent: #f59e0b;
  --border: rgba(255, 255, 255, 0.08);
}
body[data-theme="gallery-white"] {
  --bg: #fafaf9;
  --surface: #ffffff;
  --text: #18181b;
  --muted: #71717a;
  --accent: #b45309;
  --border: rgba(0, 0, 0, 0.08);
}
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.hero {
  position: relative;
  min-height: 54vh;
  display: flex;
  align-items: flex-end;
  padding: 4rem clamp(1.5rem, 6vw, 5rem) 3rem;
  background-size: cover;
  background-position: center;
  border-bottom: 1px solid var(--border);
  overflow: hidden;
}
.hero::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(to top, rgba(0,0,0,0.78) 0%, rgba(0,0,0,0.28) 55%, rgba(0,0,0,0.12) 100%);
}
.hero-inner {
  position: relative;
  z-index: 1;
  max-width: 900px;
  color: #fff;
}
.hero h1 {
  font-size: clamp(2.1rem, 5vw, 3.8rem);
  font-weight: 600;
  letter-spacing: -0.03em;
  line-height: 1.1;
}
.hero p.subtitle {
  margin-top: 0.75rem;
  font-size: clamp(1rem, 2vw, 1.25rem);
  color: rgba(255,255,255,0.85);
  max-width: 650px;
}
.hero .meta {
  margin-top: 1.1rem;
  font-size: 0.82rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: rgba(255,255,255,0.7);
}
main {
  max-width: 1480px;
  margin: 0 auto;
  padding: 2.5rem clamp(1rem, 4vw, 3rem) 5rem;
}
.gallery-grid {
  columns: 1;
  column-gap: 1.25rem;
}
@media (min-width: 640px) { .gallery-grid { columns: 2; } }
@media (min-width: 1024px) { .gallery-grid { columns: 3; } }
body[data-theme="filmstrip"] .gallery-grid {
  columns: 1;
  max-width: 960px;
  margin: 0 auto;
}
.card {
  break-inside: avoid;
  margin-bottom: 1.25rem;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}
.card:hover {
  transform: translateY(-2px);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.22);
}
.card img {
  width: 100%;
  height: auto;
  display: block;
}
.card-meta {
  padding: 0.75rem 0.95rem;
}
.card-title {
  font-size: 0.92rem;
  font-weight: 500;
}
.card-caption {
  font-size: 0.82rem;
  color: var(--muted);
  margin-top: 0.2rem;
}
.card-exif {
  font-size: 0.72rem;
  color: var(--muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  margin-top: 0.35rem;
  opacity: 0.82;
}
.lightbox {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(5, 6, 8, 0.96);
  display: none;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
  color: #f4f4f5;
}
.lightbox.open { display: flex; }
.lightbox img {
  max-width: 92vw;
  max-height: 78vh;
  object-fit: contain;
  border-radius: 4px;
  box-shadow: 0 24px 70px rgba(0,0,0,0.6);
}
.lb-caption {
  margin-top: 1rem;
  text-align: center;
  max-width: 720px;
}
.lb-caption .t { font-size: 1rem; font-weight: 500; }
.lb-caption .c { font-size: 0.88rem; color: #a1a1aa; margin-top: 0.2rem; }
.lb-caption .e { font-size: 0.75rem; color: #71717a; font-family: ui-monospace, monospace; margin-top: 0.35rem; }
.lb-btn {
  position: fixed;
  background: rgba(255,255,255,0.1);
  border: 1px solid rgba(255,255,255,0.16);
  color: #fff;
  width: 44px;
  height: 44px;
  border-radius: 999px;
  font-size: 1.25rem;
  cursor: pointer;
  display: grid;
  place-items: center;
}
.lb-btn:hover { background: rgba(255,255,255,0.2); }
.lb-close { top: 1.25rem; right: 1.25rem; }
.lb-play { top: 1.25rem; right: 4.5rem; width: auto; padding: 0 1rem; font-size: 0.82rem; font-weight: 600; }
.lb-prev { left: 1.25rem; top: 50%; transform: translateY(-50%); }
.lb-next { right: 1.25rem; top: 50%; transform: translateY(-50%); }
.hero-play {
  margin-top: 1.25rem;
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.55rem 1.1rem;
  border-radius: 999px;
  background: var(--accent);
  color: #09090b;
  font-size: 0.85rem;
  font-weight: 600;
  border: none;
  cursor: pointer;
}
.hero-play:hover { filter: brightness(1.08); }
footer {
  text-align: center;
  padding: 2.5rem 1rem;
  font-size: 0.8rem;
  color: var(--muted);
  border-top: 1px solid var(--border);
}
"""

STATIC_JS = """
(() => {
  const photos = window.LUMINA_SHOWCASE || [];
  const lb = document.getElementById('lightbox');
  const lbImg = document.getElementById('lb-img');
  const lbTitle = document.getElementById('lb-title');
  const lbCaption = document.getElementById('lb-caption');
  const lbExif = document.getElementById('lb-exif');
  const lbPlay = document.getElementById('lb-play');
  let cur = 0;
  let timer = null;

  function setPlaying(on) {
    if (timer) { clearInterval(timer); timer = null; }
    if (on) {
      timer = setInterval(() => show(cur + 1), 5000);
      if (lbPlay) lbPlay.textContent = '⏸ Pause';
    } else if (lbPlay) {
      lbPlay.textContent = '▶ Slideshow';
    }
  }

  function show(i) {
    if (!photos.length) return;
    cur = (i + photos.length) % photos.length;
    const p = photos[cur];
    lbImg.src = p.full;
    lbImg.alt = p.title || '';
    lbTitle.textContent = p.title || '';
    lbCaption.textContent = p.caption || '';
    lbExif.textContent = p.exif_line ? `${cur + 1} / ${photos.length}  ·  ${p.exif_line}` : `${cur + 1} / ${photos.length}`;
    lb.classList.add('open');
  }

  function close() { setPlaying(false); lb.classList.remove('open'); }

  document.querySelectorAll('.card[data-idx]').forEach((el) => {
    el.addEventListener('click', () => { setPlaying(false); show(Number(el.dataset.idx)); });
  });
  const heroPlay = document.getElementById('hero-play');
  if (heroPlay) heroPlay.addEventListener('click', () => { show(0); setPlaying(true); });
  if (lbPlay) lbPlay.addEventListener('click', (e) => { e.stopPropagation(); setPlaying(!timer); });
  document.getElementById('lb-close').addEventListener('click', close);
  document.getElementById('lb-prev').addEventListener('click', (e) => { e.stopPropagation(); show(cur - 1); });
  document.getElementById('lb-next').addEventListener('click', (e) => { e.stopPropagation(); show(cur + 1); });
  lb.addEventListener('click', (e) => { if (e.target === lb) close(); });

  window.addEventListener('keydown', (e) => {
    if (!lb.classList.contains('open')) return;
    if (e.key === 'Escape') close();
    else if (e.key === ' ') { e.preventDefault(); setPlaying(!timer); }
    else if (e.key === 'ArrowRight') show(cur + 1);
    else if (e.key === 'ArrowLeft') show(cur - 1);
  });
})();
"""


def export_collection_static_site(
    collection_id: str,
    *,
    theme: str | None = None,
    strip_gps: bool = True,
    include_exif_captions: bool = True,
    max_width: int = 2400,
    author_name: str = "",
) -> dict[str, Any]:
    ensure_data_dirs()
    with db_session() as conn:
        col = conn.execute("SELECT * FROM collections WHERE id = ?", (collection_id,)).fetchone()
        if not col:
            raise ValueError("Collection not found")
        rows = conn.execute(
            """
            SELECT p.*, ci.position, ci.custom_caption, ci.focal_x, ci.focal_y
            FROM collection_items ci
            JOIN photos p ON p.id = ci.photo_id
            WHERE ci.collection_id = ? AND p.media_type = 'photo'
            ORDER BY ci.position ASC
            """,
            (collection_id,),
        ).fetchall()

    if not rows:
        raise ValueError("This collection has no photos to export yet.")

    chosen_theme = theme or col["theme"] or "editorial-dark"
    slug = slugify(col["slug"] or col["title"])
    out_dir = EXPORTS_DIR / slug
    if out_dir.exists():
        shutil.rmtree(out_dir)
    full_dir = out_dir / "images" / "full"
    thumb_dir = out_dir / "images" / "thumb"
    full_dir.mkdir(parents=True, exist_ok=True)
    thumb_dir.mkdir(parents=True, exist_ok=True)

    exported_items: list[dict[str, Any]] = []
    cover_rel = None
    cover_pos = "50% 50%"

    for idx, r in enumerate(rows):
        src = Path(r["file_path"])
        if not src.exists():
            continue
        pid = r["id"]
        full_file = full_dir / f"{pid}.webp"
        thumb_file = thumb_dir / f"{pid}.webp"
        rot = int(r["rotation"]) if "rotation" in r.keys() and r["rotation"] is not None else 0
        fw, fh = _export_webp(src, full_file, max_dim=max_width, quality=88, strip_metadata=strip_gps, rotation=rot)
        _export_webp(src, thumb_file, max_dim=800, quality=82, strip_metadata=strip_gps, rotation=rot)

        exif_dict = json.loads(r["exif_json"] or "{}")
        caption = (r["custom_caption"] or r["caption"] or "").strip()
        exif_line = _format_exif_caption({
            "camera_model": r["camera_model"],
            "exif": exif_dict,
            "taken_at": r["taken_at"],
        }) if include_exif_captions else ""

        item_meta = {
            "id": pid,
            "title": r["title"] or "",
            "caption": caption,
            "exif_line": exif_line,
            "width": fw,
            "height": fh,
            "full": f"images/full/{pid}.webp",
            "thumb": f"images/thumb/{pid}.webp",
        }
        exported_items.append(item_meta)
        if r["id"] == col["cover_photo_id"] or cover_rel is None:
            cover_rel = item_meta["full"]
            fx = r["focal_x"] if "focal_x" in r.keys() and r["focal_x"] is not None else 0.5
            fy = r["focal_y"] if "focal_y" in r.keys() and r["focal_y"] is not None else 0.5
            cover_pos = f"{round(float(fx) * 100)}% {round(float(fy) * 100)}%"

    manifest = {
        "title": col["title"],
        "subtitle": col["subtitle"] or "",
        "description": col["description"] or "",
        "author": author_name,
        "theme": chosen_theme,
        "exported_at": utc_now_iso(),
        "photo_count": len(exported_items),
        "strip_gps": strip_gps,
        "photos": exported_items,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    (out_dir / "styles.css").write_text(STATIC_CSS.strip() + "\n", encoding="utf-8")
    (out_dir / "gallery.js").write_text(STATIC_JS.strip() + "\n", encoding="utf-8")

    cards_html = []
    for idx, it in enumerate(exported_items):
        meta_parts = []
        if it["title"]:
            meta_parts.append(f'<div class="card-title">{html.escape(it["title"])}</div>')
        if it["caption"]:
            meta_parts.append(f'<div class="card-caption">{html.escape(it["caption"])}</div>')
        if it["exif_line"]:
            meta_parts.append(f'<div class="card-exif">{html.escape(it["exif_line"])}</div>')
        meta_block = f'<div class="card-meta">{"".join(meta_parts)}</div>' if meta_parts else ""
        cards_html.append(
            f'<figure class="card" data-idx="{idx}">'
            f'<img src="{html.escape(it["thumb"])}" alt="{html.escape(it["title"])}" loading="lazy" width="{it["width"]}" height="{it["height"]}" />'
            f"{meta_block}</figure>"
        )

    hero_style = f"background-image: url('{cover_rel}'); background-position: {cover_pos};" if cover_rel else ""
    byline = f"{html.escape(author_name)} · " if author_name else ""
    index_html = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(col['title'])}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body data-theme="{html.escape(chosen_theme)}">
  <header class="hero" style="{hero_style}">
    <div class="hero-inner">
      <h1>{html.escape(col['title'])}</h1>
      {f'<p class="subtitle">{html.escape(col["subtitle"])}</p>' if col["subtitle"] else ''}
      <div class="meta">{byline}{len(exported_items)} Curated Photographs</div>
      <button id="hero-play" class="hero-play">▶ Play Slideshow</button>
    </div>
  </header>
  <main>
    <section class="gallery-grid">
      {''.join(cards_html)}
    </section>
  </main>
  <footer>Curated with Lumina Studio</footer>

  <div id="lightbox" class="lightbox" role="dialog" aria-modal="true">
    <button id="lb-play" class="lb-btn lb-play" aria-label="Toggle Slideshow">▶ Slideshow</button>
    <button id="lb-close" class="lb-btn lb-close" aria-label="Close">×</button>
    <button id="lb-prev" class="lb-btn lb-prev" aria-label="Previous">‹</button>
    <button id="lb-next" class="lb-btn lb-next" aria-label="Next">›</button>
    <img id="lb-img" src="" alt="" />
    <div class="lb-caption">
      <div id="lb-title" class="t"></div>
      <div id="lb-caption" class="c"></div>
      <div id="lb-exif" class="e"></div>
    </div>
  </div>

  <script>window.LUMINA_SHOWCASE = {json.dumps(exported_items)};</script>
  <script src="gallery.js"></script>
</body>
</html>
"""
    (out_dir / "index.html").write_text(index_html, encoding="utf-8")

    # Package downloadable zip
    zip_path = EXPORTS_DIR / f"{slug}.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file in sorted(out_dir.rglob("*")):
            if file.is_file():
                zf.write(file, arcname=str(Path(slug) / file.relative_to(out_dir)))

    return {
        "slug": slug,
        "output_dir": str(out_dir),
        "index_html": str(out_dir / "index.html"),
        "zip_path": str(zip_path),
        "download_url": f"/api/exports/{slug}.zip",
        "preview_url": f"/exports/{slug}/index.html",
        "photo_count": len(exported_items),
        "theme": chosen_theme,
    }
