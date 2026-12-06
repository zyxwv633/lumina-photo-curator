export interface Source {
  id: string;
  type: 'takeout' | 'google_picker' | 'flickr_archive' | 'local_folder';
  name: string;
  path: string | null;
  photo_count: number;
  last_synced_at: string | null;
  created_at: string;
}

export interface Photo {
  id: string;
  source_id: string;
  source_name: string | null;
  source_type: string | null;
  filename: string;
  file_path: string;
  file_size: number;
  media_type: 'photo' | 'video';
  mime_type: string | null;
  taken_at: string | null;
  year: number | null;
  month: number | null;
  width: number | null;
  height: number | null;
  aspect_ratio: number;
  title: string;
  caption: string;
  tags: string[];
  camera_model: string;
  lens_model: string;
  exif: Record<string, number | string>;
  lat: number | null;
  lon: number | null;
  rating: number;
  flag: 'none' | 'pick' | 'reject';
  sharpness_score: number | null;
  technical_score: number | null;
  aesthetic_score: number | null;
  curator_score: number | null;
  is_blurry: boolean;
  dup_group_id: string | null;
  dup_group_size: number;
  is_dup_best: boolean;
  ai_indexed: boolean;
  face_count?: number;
  focal_x?: number;
  focal_y?: number;
  rotation?: number;
  thumb_url: string;
  preview_url: string;
  original_url: string;
  similarity: number | null;
  distance_km?: number | null;
  collection_ids: string[];
  album_titles: string[];
  // Present when fetched inside a collection
  position?: number;
  custom_caption?: string;
}

export interface AlbumSummary {
  id: string;
  source_id: string;
  title: string;
  description: string;
  photo_count: number;
  source_name: string;
}

export interface Collection {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  cover_photo_id: string | null;
  theme: 'editorial-dark' | 'gallery-white' | 'filmstrip';
  photo_count: number;
  created_at: string;
  updated_at: string;
  photos?: Photo[];
}

export interface Person {
  id: string;
  name: string;
  cover_face_id?: string | null;
  cover_face_url: string | null;
  face_count: number;
  photo_count: number;
  hidden?: boolean;
}

export interface FaceDetection {
  id: string;
  photo_id: string;
  person_id: string | null;
  person_name: string;
  bbox_x: number;
  bbox_y: number;
  bbox_w: number;
  bbox_h: number;
  det_score: number;
  face_sharpness: number | null;
  confirmed: boolean;
  crop_url: string;
}

export interface FaceStatus {
  model: string;
  provider: string;
  model_loaded: boolean;
  total_photos: number;
  face_indexed: number;
  total_faces: number;
  total_people: number;
  named_people: number;
}

export interface GeoPoint {
  id: string;
  lat: number;
  lon: number;
  taken_at: string | null;
  year: number | null;
  rating: number;
  flag: 'none' | 'pick' | 'reject';
  curator_score: number | null;
  title: string;
  focal_x: number;
  focal_y: number;
  thumb_url: string;
}

export interface ReverseGeoResult {
  lat: number;
  lon: number;
  city: string;
  region: string;
  country: string;
  city_line: string;
  precise: string;
  full_address: string;
}

export interface LibrarySummary {
  counts: {
    total: number;
    picked: number;
    rejected: number;
    unreviewed: number;
    top_ai: number;
    blurry: number;
    ai_indexed: number;
    four_plus: number;
    dup_unresolved: number;
    dup_total: number;
    people?: number;
    faces?: number;
    face_indexed?: number;
    geotagged?: number;
  };
  years: { year: number; count: number }[];
  albums: AlbumSummary[];
  collections: Collection[];
  sources: Source[];
  people?: Person[];
}

export interface AIStatus {
  model: string;
  device: string;
  mps_available: boolean;
  model_loaded: boolean;
  total_photos: number;
  indexed_photos: number;
}

export interface GoogleStatus {
  configured: boolean;
  connected: boolean;
  client_id_preview: string | null;
  redirect_uri: string;
  scope: string;
}

export interface DuplicateGroup {
  id: string;
  reason: 'exact' | 'perceptual' | 'burst_clip';
  recommended_photo_id: string | null;
  photo_count: number;
  resolved: boolean;
  photos: Photo[];
}

export interface JobState {
  id: string;
  kind: string;
  label: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  processed: number;
  total: number;
  message: string;
  result: Record<string, unknown>;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExportResult {
  slug: string;
  output_dir: string;
  index_html: string;
  zip_path: string;
  download_url: string;
  preview_url: string;
  photo_count: number;
  theme: string;
}
