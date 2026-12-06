# Lumina — Requirements, Design & Technical Architecture

**Lumina** is a local-first photo curation, AI triage, and portfolio showcase studio designed to unify multi-decade personal photo archives (Google Photos Takeout, Google Photos Picker API, Flickr archives, and local folders) into a fast, private, keyboard-driven darkroom workspace.

> **Scale Target:** Designed and benchmarked for **20,000+ item** personal photo & video archives spanning multiple decades, combining Google Photos Takeout exports, Flickr archives, and local folders with sub-50ms SQLite queries and ~5ms vectorized OpenCLIP search in RAM.

---

## Table of Contents

1. [Requirements](#1-requirements)
2. [Product & UX Design](#2-product--ux-design)
3. [Technical Architecture](#3-technical-architecture)
4. [Data Model & Storage](#4-data-model--storage)
5. [AI, Computer Vision & Clustering Pipelines](#5-ai-computer-vision--clustering-pipelines)
6. [Core Implementation Reference](#6-core-implementation-reference)
7. [Testing & Operations](#7-testing--operations)

---

## 1. Requirements

### 1.1 Functional Requirements

| Domain | Requirement | Implementation Highlights |
| --- | --- | --- |
| **Multi-Source Ingestion** | Import photos and videos from Google Photos Takeout exports, Google Photos Picker API (OAuth 2.0), Flickr archive catalogs (`catalog.json`), and arbitrary local folders without duplicating or altering original files. | Non-destructive indexing into SQLite (`ingest.py`), full Takeout `.supplemental-metadata.json` / `.json` / sibling-photo sidecar parsing, companion `.MP` motion-clip deduplication, and SHA-256 content fingerprinting. |
| **Rapid Curation & Triage** | Browse tens of thousands of items smoothly and perform Lightroom-style keyboard triage (`Pick`, `Reject`, `0–5` stars, auto-advance, batch actions, side-by-side synced compare, slideshow). | Virtualized infinite-scroll grid (`@tanstack/react-virtual`), full-screen Loupe View, synced pan/zoom Compare View, and full-screen Slideshow View. |
| **AI Semantic Search & Discovery** | Search by natural-language concepts (*"golden hour mountain"*, *"concert piano"*) as well as exact filenames or metadata, and find visually similar photos. | On-device OpenCLIP (`ViT-B-32`) vector embeddings accelerated via Apple Silicon MPS with automatic literal filename bypass. |
| **Face Recognition & People Filtering** | Detect faces, cluster identities accurately without merging distinct people in the same photo, allow inline face naming/dismissal directly on photos, and filter by single or exact multi-person combinations. | InsightFace (`buffalo_l`: RetinaFace + 512-d ArcFace), same-photo cannot-link clustering, face-aware `object-position` thumbnails, floating Loupe inline naming popover, and sidebar multi-select (`Only them` vs `+ Others`). |
| **Duplicates & Cohesive Bursts** | Detect exact duplicates, cross-source re-encodes (e.g., Flickr vs. Takeout), and rapid camera bursts while recommending the sharpest, highest-quality frame. | Two-stage algorithm (`dedup.py`): dual `dHash`+`pHash` + CLIP verification for duplicate cores, followed by complete-linkage time-bounded agglomerative clustering for bursts. |
| **Geographic & Chronological Exploration** | Explore geotagged memories on a world map, inspect reverse-geocoded place names, browse photos taken near any photo's location, and jump into a chronological timeline centered around any photo's timestamp. | Leaflet + Supercluster World Map (free Esri Dark Gray / Topo / Satellite tiles), cached Esri/Nominatim reverse geocoding, Haversine Nearby Photos filter, and clickable Captured timestamp (`around_time` ± window). |
| **Non-Destructive Rotation** | Fix sideways/upside-down photos cleanly without touching original files on disk. | `photos.rotation` (`0/90/180/270`) updates cached WebP thumbs/previews, transforms stored face bounding boxes & focal points atomically, and rotates on-the-fly when serving originals. |
| **Showcase Publishing & Export** | Assemble curated collections with custom captions, ordering, and visual themes, then publish as self-contained static websites + downloadable `.zip` archives. | Showcase Studio (`ShowcaseStudio.tsx` + `exporter.py`) with 3 editorial themes (`Editorial Dark`, `Gallery White`, `Filmstrip`), automatic EXIF/GPS stripping, and zero-dependency HTML/CSS/JS output. |

### 1.2 Non-Functional Requirements

- **Local-First & Private:** All indexing, OpenCLIP inference, face recognition, clustering, and storage run 100% locally on the user's machine. Original media files on disk are **never modified, moved, or deleted**.
- **Interactive Performance at 20k+ Scale:** Sub-50ms library/face/timeline queries in SQLite WAL mode, ~5ms vectorized OpenCLIP cosine search across 20k embeddings in RAM, and 60fps virtualized grid scrolling.
- **Zero Paid API Dependencies:** Free Esri ArcGIS map tiles and cached Esri/Nominatim reverse geocoding (no API keys, no watermarks).
- **Resilient Long-Running Jobs:** Background thread-pool execution (`jobs.py`) with Server-Sent Events (SSE) streaming real-time progress to the UI without blocking API requests.

---

## 2. Product & UX Design

### 2.1 Visual Design System

Lumina adopts a **Darkroom Studio** aesthetic modeled after professional photo-curation suites so photographs remain the primary source of color and contrast:

- **Palette:** Deep obsidian canvas (`#090a0d`, `#0e1015`, `#141720`) with subtle translucent borders (`white/[0.08]`), warm amber accents (`amber-400`) for active selections and AI highlights, emerald (`emerald-400`) for Picks, rose (`rose-400`) for Rejects, and sky (`sky-400`) for People & Faces.
- **Face-Aware Thumbnails:** Every grid card applies `object-position` using the smart focal point (`focal_x`, `focal_y`) computed from detected face bounding boxes, preventing portraits from being decapitated in square crops.
- **Keyboard-First Ergonomics:** Every triage action is reachable in one keystroke in Loupe View (`P` Pick, `X` Reject, `U` Unflag, `0–5` Stars, `R`/`Shift+R` Rotate, `F` Face Boxes, `Z` Zoom, `I` Inspector, `C` Compare, `G`/`Esc` Back to Grid, `←`/`→` or `J`/`K` Navigate).

### 2.2 Key Views & User Flows

> *All screenshots below were captured from the live Lumina UI running against a 100% synthetic demo dataset (AI-generated travel/portrait photographs and fictional names).*

#### Library Grid & Darkroom Sidebar
The primary workspace pairs a collapsible **Darkroom Sidebar** (Smart Views, Local Vision AI MPS status bar, multi-select **Top People** avatars, Showcase Galleries, Sources, Years, and Albums) with a **Filter Bar** (semantic/literal search, star filters, sort selector, quality floor slider, thumbnail density slider, and Slideshow launch) above a virtualized infinite-scroll photo grid. Clicking multiple faces in **Top People** toggles an exact multi-person filter (`Only them` vs `+ Others`).

![Lumina Library Grid & Darkroom Sidebar](demo-screenshots/01-library-grid.png)

#### Loupe View, Inspector & Mini Location Map
Clicking any photo opens the full-screen **Loupe View** with top triage controls, quick rotation buttons (`R` / `Shift+R`), face overlay toggle, filmstrip scrubber, and a toggleable right-hand **Inspector**:
- **AI Quality Breakdown:** Curator score, Sharpness, Exposure, and Composition bars.
- **Clickable Captured Timestamp:** Clicking the capture date/time opens the grid in **Around Time** mode (photos before and after within a selectable ±1h / ±6h / ±24h / ±72h / ±7d window, auto-centered on the anchor photo).
- **Location Mini-Map & Nearby Photos:** Interactive Leaflet preview with Map/Satellite toggle, cached reverse-geocoded place name linked to Google Maps, and a **Nearby Photos** strip showing distance badges (`same spot`, `50 m`, `100 m`) with one-click **Browse Nearby**.
- **Visually Similar (CLIP):** Instant nearest-neighbor strip computed from OpenCLIP vectors.

![Lumina Loupe View with Inspector and Mini Location Map](demo-screenshots/02-loupe-inspector.png)

#### Inline Face Tagging (Inspector Open or Closed)
Clicking any face bounding box or **`+ Name`** badge directly on a photo opens a floating inline edit popover anchored above or below the face box (with edge clamping so it never clips offscreen). The input auto-focuses with autocomplete across all named people in the library, supports `Enter` to save, **Not a face** to dismiss false positives, and `Esc` or backdrop click to dismiss only the popover while staying in Loupe View.

![Floating Inline Face-Tagging Popover in Loupe View](demo-screenshots/03-loupe-inline-face-tag.png)

#### People & Face Recognition
The **People & Faces** directory displays every detected person cluster with sharp, padded circular face crops (`256×256` WebP), photo counts, inline renaming, cluster merging, hiding, and on-demand **Re-Cluster** / **Scan New Photos** actions.

![People & Face Recognition Directory](demo-screenshots/04-people-faces.png)

#### Interactive World Map
The **World Map** plots all geotagged items using client-side **Supercluster** photo-thumbnail pins over free **Esri** basemaps (`Dark Studio`, `Terrain`, `Satellite`). Panning or zooming dynamically updates the collapsible **In Map View** photo drawer, which supports Year, Picked, Top AI, and Sort filters.

![Interactive World Photo Map](demo-screenshots/05-world-map.png)

#### Near-Duplicates & Cohesive Camera Bursts
The **Duplicates & Bursts** workspace surfaces exact duplicates, cross-source copies (Flickr + Google Takeout), and rapid camera bursts as reviewable stacks. Each stack highlights the AI-recommended **Best** shot (ranked by flag, curator score, sharpness, and pixel resolution) and supports one-click **Keep This One**, **Keep Recommended & Reject Rest**, **Synced Compare**, or **Auto-Keep Best in All**.

![Near-Duplicates & Cohesive Camera Bursts](demo-screenshots/06-duplicates-bursts.png)

#### Showcase Studio & Static Portfolio Export
**Showcase Studio** turns curated Picks or AI highlights into shareable portfolios. Users can create multiple collections, auto-fill Top 24 AI picks, reorder frames, set custom captions and cover images, switch between **Editorial Dark**, **Gallery White**, and **Filmstrip** themes, play a full-screen Slideshow, preview live, or **Export Static Site** (self-contained HTML/CSS/JS + WebP images with stripped EXIF/GPS + downloadable `.zip`).

![Showcase Studio & Collection Publisher](demo-screenshots/07-showcase-studio.png)

---

## 3. Technical Architecture

### 3.1 System Overview

Lumina uses a decoupled two-tier local web architecture: a **React 19 + TypeScript** SPA served via Vite on `http://127.0.0.1:5173` communicating with a **FastAPI** backend on `http://127.0.0.1:8000` backed by **SQLite (WAL mode)** and local disk caches.

```mermaid
flowchart TB
    subgraph Client["Frontend SPA (React 19 + Vite :5173)"]
        UI["Views: Grid · Loupe · Map · People · Duplicates · Compare · Slideshow · Showcase"]
        Store["Zustand Store (useStudioStore.ts)"]
        API["Typed API Client + SSE Job Listener (client.ts)"]
        UI <--> Store <--> API
    end

    subgraph Server["Backend API (FastAPI + Uvicorn :8000)"]
        Routers["REST Routers\n(photos · faces · ai · duplicates · collections · sources · google_picker)"]
        Media["Media Server\n(/media/thumb · /preview · /face · /original · /exports)"]
        Jobs["Background JobManager\n(ThreadPoolExecutor + SSE Stream)"]
        Services["Core Services\n(ingest · thumbnails · quality · vision_ai · faces_ai · dedup · exporter · picker_client)"]
        Routers --> Services
        Routers --> Jobs
        Jobs --> Services
    end

    subgraph AI["On-Device AI / ML Engines"]
        CLIP["OpenCLIP ViT-B-32\n(PyTorch Apple Silicon MPS)"]
        Faces["InsightFace buffalo_l\n(RetinaFace + ArcFace ONNX)"]
    end

    subgraph Storage["Local Storage (Non-Destructive)"]
        DB[("SQLite WAL\ndata/lumina.db")]
        Cache["WebP Caches & Exports\n(thumbnails · previews · faces · exports)"]
        Originals[("Original Archives (Read-Only)\nGoogle Takeout · Flickr Archive · Local Folders")]
    end

    API <-->|"REST JSON + SSE"| Routers
    UI <-->|"WebP / JPEG / Video"| Media
    Services --> CLIP
    Services --> Faces
    Services <--> DB
    Services --> Cache
    Media --> Cache
    Media -.->|"Read-Only"| Originals
    Services -.->|"Read-Only"| Originals
```

### 3.2 Technology Stack

| Layer | Technologies & Versions | Role |
| --- | --- | --- |
| **Frontend Core** | React `19.1`, TypeScript `5.8`, Vite `6.3`, Tailwind CSS `4.1`, Lucide Icons `0.511` | Responsive Darkroom UI and strict type-safe component hierarchy |
| **Frontend State & Rendering** | Zustand `5.0`, `@tanstack/react-virtual` `3.13`, Leaflet `1.9`, Supercluster `9.1` | Centralized filter/triage state, 20k-item virtualized grid, WebGL-free map clustering |
| **Backend Core** | Python `3.13`, FastAPI `>=0.115`, Uvicorn `>=0.34`, Pydantic `>=2.10`, httpx `>=0.28` | High-throughput REST API, SSE progress streams, and media serving |
| **Imaging & Quality** | Pillow `>=11.1`, `pillow-heif` `>=0.21`, `imagehash` `>=4.3`, NumPy `>=2.2`, `ffmpeg` (optional CLI) | EXIF/HEIC/WebP decoding, video frame extraction, Laplacian sharpness, dHash/pHash |
| **Local AI / ML** | PyTorch `>=2.6` (MPS), `open-clip-torch` `>=2.30`, InsightFace `>=0.7.3`, ONNX Runtime `>=1.20`, scikit-learn `>=1.6` | Semantic search, zero-shot aesthetic curation, face detection & identity clustering |
| **Persistence** | SQLite 3 (WAL mode, foreign keys, 64MB cache) | Single-file zero-config relational + binary `float16` embedding store |

### 3.3 Background Jobs & SSE Progress Flow

Heavy pipelines (Takeout import, OpenCLIP indexing, InsightFace scanning, duplicate/burst detection, static site export) execute asynchronously in `JobManager` (`backend/app/jobs.py`) so browsing stays responsive:

```mermaid
sequenceDiagram
    participant UI as Frontend (JobProgressToast)
    participant API as FastAPI Router
    participant JM as JobManager (ThreadPool)
    participant Svc as Service (ingest / vision_ai / faces_ai / dedup)
    participant DB as SQLite WAL

    UI->>API: POST /api/ai/duplicates/scan
    API->>JM: submit(kind="dup_scan", fn=detect_duplicates_and_bursts)
    API-->>UI: 200 { job: { id, status: "running" } }
    UI->>API: EventSource GET /api/jobs/{id}/events
    loop Every stage / batch
        Svc->>DB: Read / batch write
        Svc->>JM: update(job_id, progress, message)
        JM-->>UI: SSE data: { status, progress, message }
    end
    Svc-->>JM: return summary dict
    JM-->>UI: SSE data: { status: "completed", result }
    UI->>API: Refresh library summary & active view
```

### 3.4 Media Serving & Non-Destructive Rotation

- **Thumbnails (`/media/thumb/{photo_id}`):** Lazily generated `480px` max-edge WebP (`quality=82`) cached in `data/thumbnails/{id}.webp`. For videos, extracts a representative frame via `ffmpeg` (`-ss 1` fallback to `0`).
- **Previews (`/media/preview/{photo_id}`):** Lazily generated `1800px` max-edge WebP (`quality=86`) cached in `data/previews/{id}.webp` for instant Loupe rendering.
- **Originals (`/media/original/{photo_id}`):** Streams the original file read-only (`FileResponse`). If a photo has a user rotation override (`90/180/270`), renders the rotated JPEG in memory without touching the source file.
- **Rotation Side Effects (`POST /api/photos/{photo_id}/rotate`):** Updates `photos.rotation = (rotation + delta) % 360`, swaps `width`/`height` for 90°/270° turns, transforms `focal_x`/`focal_y` and every `faces` bounding box (`bbox_x/y/w/h`) to the new orientation, deletes stale cached thumb/preview WebPs (plus regenerates face crops), and appends `?v=<updated_at>` cache-busting query params so the browser refreshes immediately.

---

## 4. Data Model & Storage

### 4.1 SQLite Configuration

`backend/app/db.py` initializes `data/lumina.db` with production local-app pragmas on every connection:
- `PRAGMA journal_mode=WAL` (concurrent readers while background jobs write)
- `PRAGMA synchronous=NORMAL` (fast safe commits)
- `PRAGMA foreign_keys=ON` (cascading cleanup on source/photo/collection delete)
- `PRAGMA cache_size=-65536` (64 MB page cache) and `PRAGMA busy_timeout=30000` (30s lock tolerance)

### 4.2 Entity-Relationship Schema

```mermaid
erDiagram
    sources ||--o{ photos : "owns"
    sources ||--o{ albums : "owns"
    photos ||--o| photo_embeddings : "has CLIP vector"
    photos ||--o{ faces : "contains"
    people ||--o{ faces : "assigned to"
    duplicate_groups ||--o{ photos : "groups"
    photos }o--o{ albums : "photo_albums"
    collections ||--o{ collection_items : "ordered items"
    photos ||--o{ collection_items : "featured in"

    sources {
        TEXT id PK
        TEXT type "takeout | flickr_archive | local_folder | google_picker"
        TEXT name
        TEXT path
        INTEGER photo_count
    }
    photos {
        TEXT id PK
        TEXT source_id FK
        TEXT file_path UNIQUE
        TEXT filename
        TEXT media_type "photo | video"
        TEXT taken_at
        INTEGER year
        REAL lat
        REAL lon
        INTEGER rotation "0 | 90 | 180 | 270"
        TEXT sha256
        TEXT dhash
        TEXT phash
        REAL sharpness_score
        REAL exposure_score
        REAL aesthetic_score
        REAL curator_score
        REAL focal_x
        REAL focal_y
        INTEGER rating "0..5"
        TEXT flag "none | pick | reject"
        TEXT dup_group_id FK
        INTEGER is_dup_best
    }
    photo_embeddings {
        TEXT photo_id PK_FK
        TEXT model_name
        INTEGER dim "512"
        BLOB vector_f16 "1024 bytes"
    }
    people {
        TEXT id PK
        TEXT name
        TEXT cover_face_id
        INTEGER face_count
        INTEGER photo_count
        INTEGER hidden
    }
    faces {
        TEXT id PK
        TEXT photo_id FK
        TEXT person_id FK
        REAL bbox_x
        REAL bbox_y
        REAL bbox_w
        REAL bbox_h
        REAL det_score
        REAL face_sharpness
        BLOB embedding_f16 "512-d ArcFace"
        INTEGER confirmed
        INTEGER dismissed
    }
    duplicate_groups {
        TEXT id PK
        TEXT reason "exact | perceptual | burst_clip"
        TEXT recommended_photo_id
        INTEGER photo_count
        INTEGER resolved
    }
    collections {
        TEXT id PK
        TEXT slug UNIQUE
        TEXT title
        TEXT theme "editorial-dark | gallery-white | filmstrip"
        TEXT cover_photo_id
    }
    collection_items {
        TEXT collection_id PK_FK
        TEXT photo_id PK_FK
        INTEGER position
        TEXT custom_caption
    }
```

An additional `kv_store(key PRIMARY KEY, value, updated_at)` table stores Google Picker OAuth tokens/credentials and persistent reverse-geocoding cache entries (`revgeo:<lat_4dp>,<lon_4dp>`) so repeated location lookups resolve in `<1ms` offline.

### 4.3 Indexing Strategy & Query Performance

Lumina maintains **19 explicit B-tree indexes** covering every primary filter dimension (`taken_at`, `year`, `flag`, `rating`, `curator_score`, `sharpness_score`, `is_blurry`, `dhash`, `sha256`, `dup_group_id`, `source_id`, `file_path`, `photo_albums`, `collection_items`, and `faces`).

**Key Query Optimization (Multi-Person Filtering):**
Correlated `EXISTS (SELECT 1 FROM faces ...)` clauses caused SQLite's planner to repeatedly scan `idx_faces_person` across 20k photos (~20 seconds). Adding composite indexes `idx_faces_person_photo(person_id, photo_id)` and `idx_faces_photo_person(photo_id, person_id)` and rewriting multi-person queries as materialized `p.id IN (SELECT f.photo_id FROM faces f ... GROUP BY f.photo_id HAVING COUNT(DISTINCT f.person_id) = ?)` plus exact-person exclusion (`NOT IN (...)` when `exact_people=true`) reduced query latency from **~20,000 ms to ~17 ms** (>1,000× speedup).

---

## 5. AI, Computer Vision & Clustering Pipelines

### 5.1 Image Quality Metrics & Perceptual Hashing (`quality.py`)

During ingestion, every photo is analyzed at `320px` working resolution to produce instant objective metrics before deep-learning models even run:
- **Sharpness (`0–100`):** Variance of a 2D discrete Laplacian convolution on grayscale pixels, log-scaled to `0–100`. Photos below `22.0` are flagged `is_blurry = 1`.
- **Exposure (`0–100`):** Evaluates luminance mean proximity to mid-tone target (`0.48`), dynamic range spread (5th–95th percentile contrast), and clipped shadow/highlight fraction.
- **Perceptual Hashes:** 64-bit `dHash` (horizontal gradient) and 64-bit `pHash` (2D DCT frequency) computed via `imagehash` and stored as 16-char hex strings.

### 5.2 OpenCLIP Semantic Search & Zero-Shot Curation (`vision_ai.py`)

- **Model & Acceleration:** `open_clip` `ViT-B-32` (`laion2b_s34b_b79k`), auto-selecting Apple Silicon **MPS**, CUDA, or CPU. Embeddings are L2-normalized 512-d vectors stored compactly as `float16` blobs (1 KB/photo → ~20 MB total RAM for 20,000 items).
- **Zero-Shot Aesthetic Scoring:** Each photo's embedding is scored against curated positive prompt embeddings (*"an award-winning professional photograph..."*) minus negative prompt embeddings (*"a blurry out-of-focus accidental snapshot..."*) to yield `aesthetic_score` (`0–100`).
- **Composite Curator Score:**
  $$\text{curator\_score} = 0.50 \cdot \text{aesthetic} + 0.30 \cdot \text{sharpness} + 0.20 \cdot \text{exposure}$$
- **Hybrid Search with Literal Filename Bypass (`photos.py`):** Natural-language queries encode the query text via OpenCLIP and compute vectorized cosine similarity (`mat @ q_vec`) combined with a `+1.0` text-match boost. Queries matching filename patterns (e.g., `IMG_20240101_120000`, `DSC_0042`, `.jpg`) automatically bypass CLIP semantic expansion so exact filename searches return only matching files.

### 5.3 Face Detection, Smart Focal Point & Identity Clustering (`faces_ai.py`)

- **Detection & Embeddings:** InsightFace `buffalo_l` (`RetinaFace` detector + 512-d L2-normalized `ArcFace` embeddings) run over multi-threaded batches (`ThreadPoolExecutor`), caching padded `256×256` WebP face crops in `data/faces/{face_id}.webp` and computing per-face Laplacian sharpness (`face_sharpness`).
- **Smart Focal Point (`_compute_smart_focal_point`):** Weights detected face centers by face area (with upper-third portrait bias) so thumbnails frame faces cleanly.
- **Anti-Chaining Identity Clustering with Cannot-Link Constraints:**
  1. Preserves user-confirmed assignments (`confirmed = 1`) as anchor centroids.
  2. Assigns unconfirmed faces to the highest-similarity centroid above threshold (`cosine >= 0.44` for confirmed anchors, `>= 0.48` for auto clusters) using O(N) vectorized centroid matching rather than transitive Union-Find.
  3. Enforces a strict **same-photo cannot-link rule**: two faces detected in the same `photo_id` can never be assigned to the same `person_id` cluster, preventing lookalike family members photographed together from merging.
  4. Selects each person's cover avatar by ranking `det_score`, `face_sharpness`, and face size.

### 5.4 Two-Stage Cohesive Duplicate & Burst Detection (`dedup.py`)

Single-linkage perceptual hashing or long CLIP time windows easily chain hundreds of unrelated photos together (e.g., horizontal-gradient sunsets sharing `dHash = f0f0f0f0f0f0f0f0`, pitch-black frames sharing `0000000000000000`, or slow scene drift over hours). Lumina solves this with a **two-stage cohesive algorithm**:

1. **Stage 1 — Exact & Dual-Hash Duplicate Cores:**
   - Groups exact `sha256` matches.
   - Matches perceptual duplicates only when **both** `dHash <= 8` **and** `pHash <= 8` with `dHash + pHash <= 12`, excluding degenerate low-entropy solid/black hashes (`popcount` outside `4..60`), and cross-checking `CLIP cosine >= 0.92` whenever embeddings exist.
   - This cleanly links Flickr + Google Takeout copies of the same photo (even across timezone offsets) with zero false positives.
2. **Stage 2 — Complete-Linkage Cohesive Camera Bursts:**
   - Computes L2-normalized centroid embeddings and per-source timestamp intervals for each Stage 1 duplicate core.
   - Generates candidate burst edges between cores within `burst_window_seconds = 180s` (3 minutes, same source) with `CLIP cosine >= 0.92`.
   - Sorts edges by **highest similarity first** and merges two clusters only if:
     - **Bounded Burst Span:** Merging keeps every source's total time span `<= max_burst_span_seconds` (`360s` = 6 minutes).
     - **Complete-Linkage Cohesion Floor:** The **minimum** pairwise cosine similarity across *all* cores between the two clusters is `>= max(0.84, clip_burst_threshold - 0.05)` (`0.87` at default `0.92`), eliminating transitive drift chains.
3. **Best-Frame Recommendation:** Ranks each stack by `(not_rejected, is_pick, curator_score, sharpness_score, pixel_area)` to pick `recommended_photo_id` and automatically marks stacks as `resolved = 1` when one photo is picked and the rest are rejected.

---

## 6. Core Implementation Reference

### 6.1 Backend Module Map (`backend/app/`)

| Module | Lines | Responsibility |
| --- | ---: | --- |
| `main.py` | 142 | FastAPI app lifespan, CORS, router mounting, SSE job events, `/media/*` serving, `/exports` static mount |
| `db.py` | 236 | SQLite WAL connection context manager, schema DDL, automatic migrations (`rotation`, composite face indexes) |
| `jobs.py` | 131 | `JobManager` thread-pool executor, thread-safe progress updates, async SSE stream generator |
| `models.py` | 144 | Pydantic request/response schemas for sources, triage, rotation, faces, duplicates, and collections |
| `services/ingest.py` | 699 | Google Takeout (nested folders, `.supplemental-metadata.json`, sibling `.MP`/`.MP4` sidecars, Trash/Failed Videos skip), Flickr `catalog.json`, local folder ingest |
| `services/thumbnails.py` | 137 | EXIF-oriented image loader with non-destructive rotation, WebP thumb/preview generator, `ffmpeg` video frame capture |
| `services/quality.py` | 95 | Laplacian sharpness, luminance/contrast exposure scoring, `dHash`/`pHash` computation |
| `services/vision_ai.py` | 313 | OpenCLIP `ViT-B-32` batch indexing on MPS/CPU, in-memory `float32` normalized search matrix, zero-shot aesthetic scoring |
| `services/faces_ai.py` | 540 | InsightFace `buffalo_l` multi-threaded scanning, face crop extraction, smart focal point, cannot-link centroid clustering |
| `services/dedup.py` | 358 | Two-stage exact/dual-hash + complete-linkage cohesive CLIP burst clustering |
| `services/exporter.py` | 487 | Self-contained static website generator (3 themes, EXIF-stripped WebP conversion, lightbox, slideshow, `.zip` packaging) |
| `services/picker_client.py` | 297 | Google Photos Picker API OAuth 2.0 flow, session polling, and local media download |

### 6.2 REST API Surface

| Router / Prefix | Key Endpoints |
| --- | --- |
| **Core & Media** (`main.py`) | `GET /api/health`, `GET /api/jobs`, `GET /api/jobs/{id}/events` (SSE), `GET /media/{thumb,preview,face,original}/{id}`, `GET /api/exports/{filename}` |
| **Library & Photos** (`/api`) | `GET /api/library/summary`, `GET /api/photos` (search, flags, rating, year, source, album, `person_ids` + `exact_people`, `around_time` + `window_hours`, `near_lat/lon/km`), `GET /api/photos/geo`, `GET /api/geo/reverse`, `GET /api/photos/{id}`, `GET /api/photos/{id}/similar`, `GET /api/photos/{id}/nearby`, `PATCH /api/photos/{id}`, `POST /api/photos/{id}/rotate`, `POST /api/photos/batch` |
| **AI & Dedup** (`/api/ai`, `/api/duplicates`) | `GET /api/ai/status`, `POST /api/ai/index`, `POST /api/ai/duplicates/scan`, `GET /api/duplicates`, `POST /api/duplicates/{id}/resolve`, `POST /api/duplicates/auto-resolve-all` |
| **People & Faces** (`/api`) | `GET /api/faces/status`, `POST /api/faces/scan`, `POST /api/faces/recluster`, `GET /api/people`, `PATCH /api/people/{id}`, `POST /api/people/merge`, `GET /api/photos/{id}/faces`, `PATCH /api/faces/{id}` |
| **Collections & Export** (`/api/collections`) | `GET/POST /api/collections`, `GET/PATCH/DELETE /api/collections/{id}`, `POST/DELETE/PATCH /api/collections/{id}/photos`, `PUT /api/collections/{id}/reorder`, `POST /api/collections/{id}/export` |
| **Sources & Picker** (`/api/sources`, `/api/google-picker`) | `GET/POST /api/sources`, `POST /api/sources/{id}/sync`, `DELETE /api/sources/{id}`, `GET/POST /api/google-picker/{status,credentials,disconnect,auth-url,callback,sessions}` |

### 6.3 Frontend Architecture (`frontend/src/`)

- **Central Store (`store/useStudioStore.ts`, 534 lines):** Single Zustand store managing active navigation mode (`library`, `map`, `people`, `duplicates`, `showcase`), query filters (including `personIds`, `exactPeople`, `nearLocation`, `aroundTime`), paginated photo list with optimistic updates (`updatePhotoOptimistic`, `batchUpdate`, `rotatePhoto`), active overlays (`loupePhotoId`, `compareIds`, `slideshowOpen`), and SSE job subscriptions.
- **Typed API Layer (`api/client.ts`, 273 lines):** Strongly-typed fetch wrapper mirroring all backend endpoints and `EventSource` job subscriptions.
- **Component Breakdown:**
  - `Sidebar.tsx` (563 lines): Navigation, AI status card, multi-select Top People avatars, Showcase list, Sources, Years, Albums.
  - `FilterBar.tsx` (298 lines): Search input, active People (`Only them`/`+ Others`), Nearby Radius, and Around-Time window chips, star/sort/quality controls.
  - `PhotoGrid.tsx` (476 lines): Virtualized grid with infinite scroll, multi-select batch bar, face-aware focal cropping, distance badges, and Anchor photo auto-centering.
  - `LoupeView.tsx` (845 lines): Full-screen viewer, keyboard triage, rotation, clickable timestamp, face bounding boxes with floating inline naming popover, Inspector, and filmstrip.
  - `MiniLocationMap.tsx` (239 lines): Inspector Leaflet mini-map, cached reverse-geocoded place link, and Nearby Photos thumbnail strip.
  - `MapView.tsx` (549 lines): Full-screen World Map with Esri basemap switcher, Supercluster photo pins, and reactive viewport drawer.
  - `PeopleView.tsx` (332 lines): People directory, inline rename, merge, hide, and face scan controls.
  - `DuplicatesView.tsx` (181 lines) & `CompareView.tsx` (209 lines): Stack triage and synced pan/zoom side-by-side comparison.
  - `ShowcaseStudio.tsx` (552 lines) & `SlideshowView.tsx` (457 lines): Editorial collection builder, static site export workflow, and Ken Burns / auto-advance slideshow.
  - `ImportModal.tsx` (388 lines), `JobProgressToast.tsx` (60 lines), `ShortcutsModal.tsx` (61 lines).

---

## 7. Testing & Operations

### 7.1 Running Locally

```bash
cd lumina-photo-curator
./start.sh
```

`start.sh` launches both services and handles clean shutdown on `Ctrl+C`:
- **Backend API:** `http://127.0.0.1:8000` (FastAPI + Uvicorn)
- **Frontend Studio:** `http://127.0.0.1:5173` (Vite dev server)

### 7.2 Automated Verification Suite

- **Backend (`pytest` — 5/5 passing):**
  ```bash
  cd backend && .venv/bin/python -m pytest -v
  ```
  Covers:
  1. `test_quality_sharp_vs_blurry` — Laplacian sharpness scoring & blur classification.
  2. `test_takeout_sidecar_resolution` — `.supplemental-metadata.json` and numbered `(1).json` sidecar parsing.
  3. `test_end_to_end_takeout_dedup_triage_and_export` — Full Takeout ingest → favorite/album import → sharp-over-blurry duplicate recommendation → static website + `.zip` export with verified EXIF/GPS stripping.
  4. `test_face_focal_point_and_identity_clustering` — Smart face focal point calculation and ArcFace clustering preserving confirmed names across re-clusters.
  5. `test_dedup_prevents_dhash_collision_and_transitive_chaining` — Regression guard verifying `dHash`-only horizontal-gradient collisions (`f0f0f0f0f0f0f0f0`), pitch-black frames (`0000000000000000`), and drifting CLIP chains do not collapse into incoherent mega-clusters.
- **Frontend (`tsc` + Vite production build):**
  ```bash
  cd frontend && npm run build
  ```
  Verifies zero TypeScript errors and bundles the production SPA cleanly.
