import type {
  AIStatus,
  Collection,
  DuplicateGroup,
  ExportResult,
  FaceDetection,
  FaceStatus,
  GeoPoint,
  GoogleStatus,
  JobState,
  LibrarySummary,
  Person,
  Photo,
  ReverseGeoResult,
  Source,
} from '../types';

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const data = await res.json();
      if (data?.detail) msg = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getSummary: () => apiFetch<LibrarySummary>('/api/library/summary'),

  getSources: () =>
    apiFetch<{
      sources: Source[];
      detected_flickr_archive: { available: boolean; path: string; already_connected: boolean };
    }>('/api/sources'),

  createSource: (payload: { type: 'takeout' | 'flickr_archive' | 'local_folder'; path: string; name?: string }) =>
    apiFetch<{ source_id: string; name: string; job: JobState }>('/api/sources', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  syncSource: (sourceId: string) =>
    apiFetch<{ job: JobState }>(`/api/sources/${sourceId}/sync`, { method: 'POST' }),

  deleteSource: (sourceId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/sources/${sourceId}`, { method: 'DELETE' }),

  queryPhotos: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== null) qs.set(k, String(v));
    }
    return apiFetch<{
      total: number;
      offset: number;
      limit: number;
      used_semantic: boolean;
      photos: Photo[];
    }>(`/api/photos?${qs.toString()}`);
  },

  getGeoPhotos: (params?: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '' && v !== null && v !== false) qs.set(k, String(v));
      }
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ total: number; points: GeoPoint[] }>(`/api/photos/geo${suffix}`);
  },

  reverseGeocode: (lat: number, lon: number) =>
    apiFetch<ReverseGeoResult>(`/api/geo/reverse?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`),

  getSimilarPhotos: (photoId: string) =>
    apiFetch<{ photos: Photo[]; indexed: boolean }>(`/api/photos/${photoId}/similar`),

  getNearbyPhotos: (photoId: string, radiusKm = 5, limit = 12) =>
    apiFetch<{ total: number; radius_km: number; photos: Photo[] }>(
      `/api/photos/${photoId}/nearby?radius_km=${radiusKm}&limit=${limit}`
    ),

  updatePhoto: (
    photoId: string,
    payload: { rating?: number; flag?: 'none' | 'pick' | 'reject'; title?: string; caption?: string; tags?: string[] }
  ) =>
    apiFetch<Photo>(`/api/photos/${photoId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  rotatePhoto: (photoId: string, payload: { delta?: number; rotation?: number }) =>
    apiFetch<Photo>(`/api/photos/${photoId}/rotate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  batchUpdatePhotos: (payload: {
    photo_ids: string[];
    rating?: number;
    flag?: 'none' | 'pick' | 'reject';
    add_to_collection_id?: string;
    remove_from_collection_id?: string;
  }) =>
    apiFetch<{ updated: number }>('/api/photos/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAIStatus: () => apiFetch<AIStatus>('/api/ai/status'),

  triggerAIIndex: (force = false) =>
    apiFetch<{ job: JobState; already_running: boolean }>(`/api/ai/index?force=${force}`, { method: 'POST' }),

  triggerDuplicateScan: () =>
    apiFetch<{ job: JobState; already_running: boolean }>('/api/ai/duplicates/scan', { method: 'POST' }),

  getDuplicates: (includeResolved = false) =>
    apiFetch<{ total: number; groups: DuplicateGroup[] }>(`/api/duplicates?include_resolved=${includeResolved}`),

  resolveDuplicate: (groupId: string, keepPhotoId: string, rejectOthers = true) =>
    apiFetch<{ resolved: boolean }>(`/api/duplicates/${groupId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ keep_photo_id: keepPhotoId, reject_others: rejectOthers }),
    }),

  autoResolveAllDuplicates: () =>
    apiFetch<{ resolved_groups: number }>('/api/duplicates/auto-resolve-all', { method: 'POST' }),

  // Faces & People
  getFaceStatus: () => apiFetch<FaceStatus>('/api/faces/status'),

  triggerFaceScan: (force = false) =>
    apiFetch<{ job: JobState; already_running: boolean }>(`/api/faces/scan?force=${force}`, { method: 'POST' }),

  reclusterFaces: (distanceThreshold = 0.54) =>
    apiFetch<{ people_count: number; clustered_faces: number }>(
      `/api/faces/recluster?distance_threshold=${distanceThreshold}`,
      { method: 'POST' }
    ),

  listPeople: (includeHidden = false) =>
    apiFetch<{ people: Person[] }>(`/api/people?include_hidden=${includeHidden}`),

  updatePerson: (personId: string, payload: { name?: string; cover_face_id?: string; hidden?: boolean }) =>
    apiFetch<Person>(`/api/people/${personId}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  mergePeople: (targetPersonId: string, sourcePersonIds: string[]) =>
    apiFetch<Person>('/api/people/merge', {
      method: 'POST',
      body: JSON.stringify({ target_person_id: targetPersonId, source_person_ids: sourcePersonIds }),
    }),

  getPhotoFaces: (photoId: string) =>
    apiFetch<{ faces: FaceDetection[] }>(`/api/photos/${photoId}/faces`),

  assignFace: (
    faceId: string,
    payload: { person_id?: string | null; new_person_name?: string; dismiss?: boolean }
  ) => apiFetch<FaceDetection | { dismissed: boolean }>(`/api/faces/${faceId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }),

  // Collections & Export
  listCollections: () => apiFetch<{ collections: Collection[] }>('/api/collections'),

  createCollection: (payload: { title: string; subtitle?: string; theme?: Collection['theme'] }) =>
    apiFetch<Collection>('/api/collections', { method: 'POST', body: JSON.stringify(payload) }),

  getCollection: (id: string) => apiFetch<Collection>(`/api/collections/${id}`),

  updateCollection: (
    id: string,
    payload: Partial<Pick<Collection, 'title' | 'subtitle' | 'description' | 'cover_photo_id' | 'theme'>>
  ) => apiFetch<Collection>(`/api/collections/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  deleteCollection: (id: string) => apiFetch<{ deleted: boolean }>(`/api/collections/${id}`, { method: 'DELETE' }),

  addPhotosToCollection: (id: string, photoIds: string[]) =>
    apiFetch<Collection>(`/api/collections/${id}/photos`, {
      method: 'POST',
      body: JSON.stringify({ photo_ids: photoIds }),
    }),

  removePhotoFromCollection: (id: string, photoId: string) =>
    apiFetch<Collection>(`/api/collections/${id}/photos/${photoId}`, { method: 'DELETE' }),

  updateCollectionItem: (id: string, photoId: string, payload: { custom_caption?: string }) =>
    apiFetch<Collection>(`/api/collections/${id}/photos/${photoId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  reorderCollection: (id: string, photoIds: string[]) =>
    apiFetch<Collection>(`/api/collections/${id}/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ photo_ids: photoIds }),
    }),

  exportCollection: (
    id: string,
    payload: {
      theme?: Collection['theme'];
      strip_gps: boolean;
      include_exif_captions: boolean;
      max_width: number;
      author_name: string;
    }
  ) =>
    apiFetch<ExportResult>(`/api/collections/${id}/export`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Google Photos Picker API
  getGoogleStatus: () => apiFetch<GoogleStatus>('/api/google/status'),

  setGoogleCredentials: (client_id: string, client_secret: string) =>
    apiFetch<GoogleStatus>('/api/google/credentials', {
      method: 'POST',
      body: JSON.stringify({ client_id, client_secret }),
    }),

  disconnectGoogle: () => apiFetch<GoogleStatus>('/api/google/disconnect', { method: 'POST' }),

  getGoogleAuthUrl: () => apiFetch<{ auth_url: string }>('/api/google/auth-url'),

  createPickerSession: (maxItems = 2000) =>
    apiFetch<{ id: string; pickerUri: string; pickerUriAutoclose: string; pollingConfig?: { pollInterval?: string } }>(
      `/api/google/sessions?max_items=${maxItems}`,
      { method: 'POST' }
    ),

  pollPickerSession: (sessionId: string) =>
    apiFetch<{ id: string; mediaItemsSet?: boolean; pollingConfig?: { pollInterval?: string } }>(
      `/api/google/sessions/${sessionId}/poll`
    ),

  importPickerSession: (sessionId: string) =>
    apiFetch<{ job: JobState }>(`/api/google/sessions/${sessionId}/import`, { method: 'POST' }),

  getJobs: () => apiFetch<{ jobs: JobState[] }>('/api/jobs'),
};

export function subscribeToJob(jobId: string, onUpdate: (job: JobState) => void): () => void {
  const es = new EventSource(`/api/jobs/${jobId}/events`);
  es.onmessage = (ev) => {
    try {
      const state = JSON.parse(ev.data) as JobState;
      onUpdate(state);
      if (state.status === 'completed' || state.status === 'failed') {
        es.close();
      }
    } catch {
      // ignore parse errors
    }
  };
  es.onerror = () => {
    es.close();
  };
  return () => es.close();
}
