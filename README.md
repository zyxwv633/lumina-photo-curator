# Lumina — Photo Curation & Showcase Studio

**Lumina** is a local-first photo curation, AI semantic search, face recognition, geographic exploration, and static portfolio publishing studio built with **FastAPI**, **SQLite (WAL)**, **OpenCLIP**, **InsightFace**, and **React 19 + TypeScript**.

All indexing, AI embeddings, face clustering, and edits stay **100% local on your machine**, and your original photo files are never modified or moved.

![Lumina Library Grid (Simulated Demo Data)](docs/demo-screenshots/01-library-grid.png)

## Key Features

- **Multi-Source Non-Destructive Import:** Index Google Photos Takeout exports (including `.supplemental-metadata.json` / `.json` sidecars), Google Photos Picker API (optional OAuth), Flickr `catalog.json` archives, or any local folder.
- **Fast Darkroom Triage:** Virtualized infinite-scroll grid, full-screen Loupe View, Lightroom-style keyboard shortcuts (`P` Pick, `X` Reject, `0–5` Stars, `R`/`Shift+R` non-destructive rotation, `C` Synced Compare, Slideshow).
- **Local Vision AI Search & Scoring:** On-device OpenCLIP (`ViT-B-32`, accelerated on Apple Silicon MPS / CUDA / CPU) for natural-language semantic search, visual similarity, and zero-shot aesthetic curation scores.
- **Face Recognition & People Filtering:** InsightFace (`buffalo_l`) detection + ArcFace identity clustering with same-photo cannot-link protection, face-aware smart cropping, inline Loupe face tagging, and exact multi-person sidebar filtering (`Only them` vs `+ Others`).
- **Cohesive Duplicates & Camera Bursts:** Two-stage dual-hash (`dHash` + `pHash`) + complete-linkage CLIP burst clustering with automatic sharpest-frame recommendations.
- **World Map & Timeline Discovery:** Interactive Leaflet + Supercluster World Map (free Esri Dark / Terrain / Satellite tiles), cached reverse geocoding, Nearby Photos radius filtering, and clickable timestamp "Around Time" browsing.
- **Showcase Studio & Static Export:** Build themed photo galleries (`Editorial Dark`, `Gallery White`, `Filmstrip`) and export self-contained static websites + `.zip` archives with EXIF/GPS metadata automatically stripped.

## Prerequisites

- **Python 3.11+** (tested on Python 3.13)
- **Node.js 20+** and `npm`
- **Optional:** `ffmpeg` (for extracting video thumbnails)
- **Hardware:** Works on CPU, CUDA GPUs, or Apple Silicon Macs (MPS acceleration)

## Quick Setup with an AI Coding Agent

If you use an AI coding agent (Antigravity, Claude Code, Cursor, etc.), paste the prompt below and replace the photo folder path with yours:

```text
Clone https://github.com/zyxwv633/lumina-photo-curator.git and set up a local Lumina instance for my photo library.

My photos are located at: <PATH_TO_MY_PHOTOS_OR_GOOGLE_TAKEOUT_FOLDER>

Please do the following:
1. Check prerequisites (Python 3.11+, Node.js 20+, and optional ffmpeg for video thumbnails).
2. Create `backend/.venv`, install `backend/requirements.txt`, and install `frontend` npm packages.
3. If my path contains multiple Google Takeout `.zip` files, extract and merge them into a single `Takeout/Google Photos` folder first without altering or deleting my original files.
4. Start the backend (`127.0.0.1:8000`) and frontend (`127.0.0.1:5173`) and verify `/api/health` is healthy.
5. Import my photos non-destructively via Lumina's import API (never modify, move, or delete my original photo files).
6. Run the local AI pipelines in order and report progress/counts when finished:
   - OpenCLIP semantic search & aesthetic scoring (`/api/ai/index`)
   - Face detection & identity clustering (`/api/faces/scan`)
   - Cohesive duplicate & burst detection (`/api/ai/duplicates/scan`)
7. Confirm the app is live at http://127.0.0.1:5173 and summarize how many photos, videos, geotagged items, faces, and duplicate stacks were indexed.
```

## Manual Setup & Installation

```bash
# 1. Clone the repository
git clone https://github.com/zyxwv633/lumina-photo-curator.git
cd lumina-photo-curator

# 2. Set up the Python backend virtual environment
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cd ..

# 3. Install frontend dependencies
cd frontend
npm install
cd ..

# 4. Launch both backend (port 8000) and frontend (port 5173)
./start.sh
```

Then open **`http://127.0.0.1:5173`** in your browser and click **`+ Import`** to index your first photo folder or Google Takeout archive.

> **First-Run Model Downloads:** The first time you run **CLIP** semantic indexing or **Faces** scanning, OpenCLIP (`ViT-B-32`) and InsightFace (`buffalo_l`) automatically download their open-source model weights locally into your user cache (`~/.cache` / `~/.insightface`).

### Optional Configuration (Environment Variables)

| Variable | Default | Purpose |
| --- | --- | --- |
| `LUMINA_DATA_DIR` | `./backend/data` | Location for `lumina.db`, cached WebP thumbnails/previews, face crops, and exported showcases |
| `LUMINA_FLICKR_ARCHIVE_DIR` | `../organized` | Optional auto-detected Flickr archive folder containing `catalog.json` |
| `LUMINA_GOOGLE_REDIRECT_URI` | `http://127.0.0.1:8000/api/google/callback` | OAuth callback URI if connecting the Google Photos Picker API |
| `LUMINA_FRONTEND_ORIGIN` | `http://127.0.0.1:5173` | Frontend origin used for CORS / OAuth redirects |

## Documentation

For complete requirements, UX design, Mermaid architecture diagrams, SQLite schema, AI/ML pipelines, and REST API reference, see:

- **[Requirements, Design & Technical Architecture](docs/ARCHITECTURE.md)**

## Running Tests & Builds

```bash
# Backend unit & integration tests
cd backend && .venv/bin/python -m pytest -v

# Frontend TypeScript check & production build
cd frontend && npm run build
```
