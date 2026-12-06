import { create } from 'zustand';
import { api, subscribeToJob } from '../api/client';
import type { AIStatus, FaceStatus, JobState, LibrarySummary, Photo } from '../types';

export type MainMode = 'library' | 'map' | 'people' | 'duplicates' | 'showcase';
export type SmartView = 'all' | 'picked' | 'unreviewed' | 'top_ai' | 'blurry' | 'rejected';

export interface NearLocationFilter {
  lat: number;
  lon: number;
  radiusKm: number;
  label: string;
}

export interface AroundTimeFilter {
  takenAt: string;
  windowHours: number;
  anchorPhotoId: string;
}

interface StudioState {
  mode: MainMode;
  view: SmartView;
  sourceId: string | null;
  albumId: string | null;
  personIds: string[];
  exactPeople: boolean;
  nearLocation: NearLocationFilter | null;
  aroundTime: AroundTimeFilter | null;
  year: number | null;
  activeCollectionId: string | null;

  // Filters
  query: string;
  minRating: number;
  sort: string;
  showScoreBadges: boolean;
  thumbSize: number;

  // Data
  summary: LibrarySummary | null;
  aiStatus: AIStatus | null;
  faceStatus: FaceStatus | null;
  photos: Photo[];
  totalPhotos: number;
  usedSemantic: boolean;
  loadingPhotos: boolean;
  loadingMore: boolean;

  // Triage & modals
  selectedIds: string[];
  lastSelectedId: string | null;
  loupePhotoId: string | null;
  compareIds: string[];
  slideshowPhotos: Photo[];
  slideshowStartIndex: number;
  mapFocusTarget: { lat: number; lon: number; zoom?: number } | null;
  autoAdvance: boolean;
  showInspector: boolean;
  showImportModal: boolean;
  showShortcutsModal: boolean;

  // Active jobs & toast
  jobs: Record<string, JobState>;
  toast: string | null;

  // Actions
  refreshSummary: () => Promise<void>;
  refreshPhotos: () => Promise<void>;
  loadMorePhotos: () => Promise<void>;
  refreshAIStatus: () => Promise<void>;
  refreshFaceStatus: () => Promise<void>;
  setNav: (patch: {
    mode?: MainMode;
    view?: SmartView;
    sourceId?: string | null;
    albumId?: string | null;
    personIds?: string[];
    exactPeople?: boolean;
    nearLocation?: NearLocationFilter | null;
    aroundTime?: AroundTimeFilter | null;
    year?: number | null;
    activeCollectionId?: string | null;
  }) => void;
  togglePerson: (personId: string) => void;
  setExactPeople: (exact: boolean) => void;
  browseNearby: (lat: number, lon: number, radiusKm: number, label: string) => void;
  setNearbyRadius: (radiusKm: number) => void;
  browseAroundTime: (takenAt: string, anchorPhotoId: string, windowHours?: number) => void;
  setAroundWindowHours: (windowHours: number) => void;
  setQuery: (q: string) => void;
  setMinRating: (r: number) => void;
  setSort: (s: string) => void;
  setThumbSize: (px: number) => void;
  toggleScoreBadges: () => void;

  toggleSelect: (id: string, shiftKey?: boolean) => void;
  clearSelection: () => void;
  selectAllLoaded: () => void;

  openLoupe: (id: string | null) => void;
  openLoupeForBbox: (
    photoId: string,
    bbox: string,
    extra?: { year?: number; flag?: string; min_rating?: number; sort?: string }
  ) => Promise<void>;
  openCompare: (ids: string[]) => void;
  closeCompare: () => void;
  openSlideshow: (photos: Photo[], startIndex?: number) => void;
  closeSlideshow: () => void;
  jumpToMapLocation: (lat: number, lon: number, zoom?: number) => void;
  clearMapFocusTarget: () => void;
  toggleAutoAdvance: () => void;
  toggleInspector: () => void;
  setImportModal: (open: boolean) => void;
  setShortcutsModal: (open: boolean) => void;

  updatePhotoOptimistic: (
    photoId: string,
    patch: { rating?: number; flag?: 'none' | 'pick' | 'reject'; title?: string; caption?: string }
  ) => Promise<void>;
  rotatePhoto: (photoId: string, delta: number) => Promise<Photo | null>;
  batchUpdateSelected: (patch: {
    rating?: number;
    flag?: 'none' | 'pick' | 'reject';
    add_to_collection_id?: string;
  }) => Promise<void>;

  trackJob: (job: JobState, onDone?: () => void) => void;
  dismissJob: (jobId: string) => void;
  showToast: (msg: string) => void;
}

export const useStudioStore = create<StudioState>((set, get) => ({
  mode: 'library',
  view: 'all',
  sourceId: null,
  albumId: null,
  personIds: [],
  exactPeople: false,
  nearLocation: null,
  aroundTime: null,
  year: null,
  activeCollectionId: null,

  query: '',
  minRating: 0,
  sort: 'date_desc',
  showScoreBadges: true,
  thumbSize: 220,

  summary: null,
  aiStatus: null,
  faceStatus: null,
  photos: [],
  totalPhotos: 0,
  usedSemantic: false,
  loadingPhotos: false,
  loadingMore: false,

  selectedIds: [],
  lastSelectedId: null,
  loupePhotoId: null,
  compareIds: [],
  slideshowPhotos: [],
  slideshowStartIndex: 0,
  mapFocusTarget: null,
  autoAdvance: false,
  showInspector: true,
  showImportModal: false,
  showShortcutsModal: false,

  jobs: {},
  toast: null,

  showToast: (msg) => {
    set({ toast: msg });
    window.setTimeout(() => {
      if (get().toast === msg) set({ toast: null });
    }, 3200);
  },

  refreshSummary: async () => {
    try {
      const summary = await api.getSummary();
      set({ summary });
    } catch {
      // ignore
    }
  },

  refreshAIStatus: async () => {
    try {
      const aiStatus = await api.getAIStatus();
      set({ aiStatus });
    } catch {
      // ignore
    }
  },

  refreshFaceStatus: async () => {
    try {
      const faceStatus = await api.getFaceStatus();
      set({ faceStatus });
    } catch {
      // ignore
    }
  },

  refreshPhotos: async () => {
    const st = get();
    set({ loadingPhotos: true });
    try {
      const res = await api.queryPhotos({
        view: st.view,
        source_id: st.sourceId || undefined,
        album_id: st.albumId || undefined,
        person_ids: st.personIds.length ? st.personIds.join(',') : undefined,
        exact_people: st.personIds.length && st.exactPeople ? 'true' : undefined,
        near_lat: st.nearLocation?.lat,
        near_lon: st.nearLocation?.lon,
        near_km: st.nearLocation?.radiusKm,
        around_time: st.aroundTime?.takenAt,
        window_hours: st.aroundTime?.windowHours,
        year: st.year ?? undefined,
        min_rating: st.minRating || undefined,
        q: st.query.trim() || undefined,
        sort: st.sort,
        limit: 800,
        offset: 0,
      });
      set({
        photos: res.photos,
        totalPhotos: res.total,
        usedSemantic: res.used_semantic,
        loadingPhotos: false,
      });
    } catch {
      set({ loadingPhotos: false });
    }
  },

  loadMorePhotos: async () => {
    const st = get();
    if (st.loadingMore || st.loadingPhotos || st.photos.length >= st.totalPhotos) return;
    set({ loadingMore: true });
    try {
      const res = await api.queryPhotos({
        view: st.view,
        source_id: st.sourceId || undefined,
        album_id: st.albumId || undefined,
        person_ids: st.personIds.length ? st.personIds.join(',') : undefined,
        exact_people: st.personIds.length && st.exactPeople ? 'true' : undefined,
        near_lat: st.nearLocation?.lat,
        near_lon: st.nearLocation?.lon,
        near_km: st.nearLocation?.radiusKm,
        around_time: st.aroundTime?.takenAt,
        window_hours: st.aroundTime?.windowHours,
        year: st.year ?? undefined,
        min_rating: st.minRating || undefined,
        q: st.query.trim() || undefined,
        sort: st.sort,
        limit: 800,
        offset: st.photos.length,
      });
      set((cur) => {
        const seen = new Set(cur.photos.map((p) => p.id));
        const extra = res.photos.filter((p) => !seen.has(p.id));
        return {
          photos: [...cur.photos, ...extra],
          totalPhotos: res.total,
          loadingMore: false,
        };
      });
    } catch {
      set({ loadingMore: false });
    }
  },

  setNav: (patch) => {
    set((s) => ({
      mode: patch.mode ?? s.mode,
      view: patch.view ?? s.view,
      sourceId: patch.sourceId !== undefined ? patch.sourceId : s.sourceId,
      albumId: patch.albumId !== undefined ? patch.albumId : s.albumId,
      personIds: patch.personIds !== undefined ? patch.personIds : s.personIds,
      exactPeople:
        patch.exactPeople !== undefined
          ? patch.exactPeople
          : patch.personIds !== undefined
          ? patch.personIds.length >= 2
          : s.exactPeople,
      nearLocation: patch.nearLocation !== undefined ? patch.nearLocation : s.nearLocation,
      aroundTime: patch.aroundTime !== undefined ? patch.aroundTime : s.aroundTime,
      year: patch.year !== undefined ? patch.year : s.year,
      activeCollectionId:
        patch.activeCollectionId !== undefined ? patch.activeCollectionId : s.activeCollectionId,
      selectedIds: [],
      sort:
        patch.nearLocation === null && s.sort === 'distance_asc'
          ? 'date_desc'
          : patch.aroundTime === null && s.sort === 'date_asc'
          ? 'date_desc'
          : s.sort,
    }));
    if ((patch.mode ?? get().mode) === 'library') {
      void get().refreshPhotos();
    }
  },

  togglePerson: (personId) => {
    const cur = get().personIds;
    const exists = cur.includes(personId);
    const nextIds = exists ? cur.filter((x) => x !== personId) : [...cur, personId];
    set({
      mode: 'library',
      view: 'all',
      sourceId: null,
      albumId: null,
      year: null,
      personIds: nextIds,
      exactPeople: nextIds.length >= 2,
      selectedIds: [],
    });
    void get().refreshPhotos();
  },

  setExactPeople: (exact) => {
    set({ exactPeople: exact });
    void get().refreshPhotos();
  },

  browseNearby: (lat, lon, radiusKm, label) => {
    set({
      mode: 'library',
      view: 'all',
      sourceId: null,
      albumId: null,
      personIds: [],
      year: null,
      nearLocation: { lat, lon, radiusKm, label },
      sort: 'distance_asc',
      loupePhotoId: null,
      compareIds: [],
      slideshowPhotos: [],
      selectedIds: [],
    });
    void get().refreshPhotos();
  },

  setNearbyRadius: (radiusKm) => {
    const cur = get().nearLocation;
    if (!cur) return;
    set({ nearLocation: { ...cur, radiusKm } });
    void get().refreshPhotos();
  },

  browseAroundTime: (takenAt, anchorPhotoId, windowHours = 48) => {
    set({
      mode: 'library',
      view: 'all',
      sourceId: null,
      albumId: null,
      personIds: [],
      exactPeople: false,
      nearLocation: null,
      year: null,
      query: '',
      aroundTime: { takenAt, windowHours, anchorPhotoId },
      sort: 'date_asc',
      loupePhotoId: null,
      compareIds: [],
      slideshowPhotos: [],
      selectedIds: [],
    });
    void get().refreshPhotos();
  },

  setAroundWindowHours: (windowHours) => {
    const cur = get().aroundTime;
    if (!cur) return;
    set({ aroundTime: { ...cur, windowHours } });
    void get().refreshPhotos();
  },

  setQuery: (q) => set({ query: q }),
  setMinRating: (r) => {
    set({ minRating: r });
    void get().refreshPhotos();
  },
  setSort: (s) => {
    set({ sort: s });
    void get().refreshPhotos();
  },
  setThumbSize: (px) => set({ thumbSize: px }),
  toggleScoreBadges: () => set((s) => ({ showScoreBadges: !s.showScoreBadges })),

  toggleSelect: (id, shiftKey) => {
    const { photos, selectedIds, lastSelectedId } = get();
    if (shiftKey && lastSelectedId) {
      const a = photos.findIndex((p) => p.id === lastSelectedId);
      const b = photos.findIndex((p) => p.id === id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const range = photos.slice(lo, hi + 1).map((p) => p.id);
        const merged = Array.from(new Set([...selectedIds, ...range]));
        set({ selectedIds: merged, lastSelectedId: id });
        return;
      }
    }
    const exists = selectedIds.includes(id);
    set({
      selectedIds: exists ? selectedIds.filter((x) => x !== id) : [...selectedIds, id],
      lastSelectedId: id,
    });
  },

  clearSelection: () => set({ selectedIds: [], lastSelectedId: null }),
  selectAllLoaded: () => set((s) => ({ selectedIds: s.photos.map((p) => p.id) })),

  openLoupe: (id) => set({ loupePhotoId: id }),
  openLoupeForBbox: async (photoId, bbox, extra) => {
    try {
      const res = await api.queryPhotos({
        bbox,
        year: extra?.year,
        flag: extra?.flag,
        min_rating: extra?.min_rating,
        sort: extra?.sort || 'curator_desc',
        limit: 400,
        offset: 0,
      });
      let list = res.photos;
      if (!list.some((p) => p.id === photoId)) {
        const single = await fetch(`/api/photos/${photoId}`).then((r) => (r.ok ? r.json() : null));
        if (single) list = [single, ...list];
      }
      set({ photos: list, totalPhotos: Math.max(res.total, list.length), loupePhotoId: photoId });
    } catch {
      set({ loupePhotoId: photoId });
    }
  },
  openCompare: (ids) => set({ compareIds: ids.slice(0, 4), loupePhotoId: null }),
  closeCompare: () => set({ compareIds: [] }),
  openSlideshow: (photos, startIndex = 0) => {
    if (!photos.length) return;
    set({
      slideshowPhotos: photos,
      slideshowStartIndex: Math.max(0, Math.min(photos.length - 1, startIndex)),
      loupePhotoId: null,
      compareIds: [],
    });
  },
  closeSlideshow: () => set({ slideshowPhotos: [], slideshowStartIndex: 0 }),
  jumpToMapLocation: (lat, lon, zoom = 14) =>
    set({
      mode: 'map',
      loupePhotoId: null,
      compareIds: [],
      slideshowPhotos: [],
      mapFocusTarget: { lat, lon, zoom },
    }),
  clearMapFocusTarget: () => set({ mapFocusTarget: null }),
  toggleAutoAdvance: () => set((s) => ({ autoAdvance: !s.autoAdvance })),
  toggleInspector: () => set((s) => ({ showInspector: !s.showInspector })),
  setImportModal: (open) => set({ showImportModal: open }),
  setShortcutsModal: (open) => set({ showShortcutsModal: open }),

  updatePhotoOptimistic: async (photoId, patch) => {
    set((s) => ({
      photos: s.photos.map((p) => (p.id === photoId ? { ...p, ...patch } : p)),
      slideshowPhotos: s.slideshowPhotos.map((p) => (p.id === photoId ? { ...p, ...patch } : p)),
    }));
    try {
      const updated = await api.updatePhoto(photoId, patch);
      set((s) => ({
        photos: s.photos.map((p) => (p.id === photoId ? updated : p)),
        slideshowPhotos: s.slideshowPhotos.map((p) => (p.id === photoId ? { ...p, ...updated } : p)),
      }));
      void get().refreshSummary();
    } catch {
      void get().refreshPhotos();
    }
  },

  rotatePhoto: async (photoId, delta) => {
    try {
      const updated = await api.rotatePhoto(photoId, { delta });
      set((s) => ({
        photos: s.photos.map((p) => (p.id === photoId ? updated : p)),
        slideshowPhotos: s.slideshowPhotos.map((p) => (p.id === photoId ? { ...p, ...updated } : p)),
      }));
      get().showToast(`Rotated photo (${updated.rotation ?? 0}°)`);
      return updated;
    } catch (e: unknown) {
      get().showToast(e instanceof Error ? e.message : 'Failed to rotate photo');
      return null;
    }
  },

  batchUpdateSelected: async (patch) => {
    const ids = get().selectedIds;
    if (!ids.length) return;
    await api.batchUpdatePhotos({ photo_ids: ids, ...patch });
    get().showToast(
      patch.add_to_collection_id
        ? `Added ${ids.length} photos to showcase collection`
        : `Updated ${ids.length} photos`
    );
    set({ selectedIds: [] });
    await Promise.all([get().refreshPhotos(), get().refreshSummary()]);
  },

  trackJob: (job, onDone) => {
    set((s) => ({ jobs: { ...s.jobs, [job.id]: job } }));
    subscribeToJob(job.id, (next) => {
      set((s) => ({ jobs: { ...s.jobs, [next.id]: next } }));
      if (next.status === 'completed' || next.status === 'failed') {
        void get().refreshSummary();
        void get().refreshAIStatus();
        void get().refreshFaceStatus();
        void get().refreshPhotos();
        onDone?.();
      }
    });
  },

  dismissJob: (jobId) =>
    set((s) => {
      const copy = { ...s.jobs };
      delete copy[jobId];
      return { jobs: copy };
    }),
}));
