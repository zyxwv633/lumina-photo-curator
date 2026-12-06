import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FastForward,
  Info,
  MapPin,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  ScanFace,
  Sparkles,
  Star,
  UserPlus,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore } from '../store/useStudioStore';
import type { FaceDetection, Photo } from '../types';
import { MiniLocationMap } from './MiniLocationMap';

export const LoupeView: React.FC = () => {
  const {
    photos,
    loupePhotoId,
    openLoupe,
    openCompare,
    openSlideshow,
    updatePhotoOptimistic,
    rotatePhoto,
    browseAroundTime,
    autoAdvance,
    toggleAutoAdvance,
    showInspector,
    toggleInspector,
    summary,
    showToast,
    refreshSummary,
  } = useStudioStore();

  const [zoomed, setZoomed] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [similar, setSimilar] = useState<Photo[]>([]);
  const [faces, setFaces] = useState<FaceDetection[]>([]);
  const [namedPeople, setNamedPeople] = useState<string[]>([]);
  const [showFaces, setShowFaces] = useState(true);
  const [taggingFaceId, setTaggingFaceId] = useState<string | null>(null);
  const [faceNameDraft, setFaceNameDraft] = useState('');
  const [captionDraft, setCaptionDraft] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [colDropdown, setColDropdown] = useState(false);

  const idx = photos.findIndex((p) => p.id === loupePhotoId);
  const photo = idx >= 0 ? photos[idx] : null;

  const reloadFaces = useCallback((pid: string) => {
    api
      .getPhotoFaces(pid)
      .then((res) => setFaces(res.faces))
      .catch(() => setFaces([]));
  }, []);

  useEffect(() => {
    if (!loupePhotoId) return;
    api
      .listPeople(false)
      .then((res) =>
        setNamedPeople(res.people.map((p) => p.name.trim()).filter(Boolean))
      )
      .catch(() => {});
  }, [loupePhotoId]);

  const handleRotate = useCallback(
    async (delta: number) => {
      if (!photo || photo.media_type !== 'photo' || rotating) return;
      setRotating(true);
      try {
        const updated = await rotatePhoto(photo.id, delta);
        if (updated) reloadFaces(photo.id);
      } finally {
        setRotating(false);
      }
    },
    [photo, rotating, rotatePhoto, reloadFaces]
  );

  useEffect(() => {
    if (!photo) return;
    // Ensure background inputs (e.g. header search bar) don't swallow Loupe keyboard shortcuts
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('[data-loupe-root]')) {
      document.activeElement.blur();
    }
    setZoomed(false);
    setTaggingFaceId(null);
    setFaceNameDraft('');
    setTitleDraft(photo.title || '');
    setCaptionDraft(photo.caption || '');
    setSimilar([]);
    setFaces([]);
    reloadFaces(photo.id);
    if (photo.ai_indexed) {
      api
        .getSimilarPhotos(photo.id)
        .then((res) => setSimilar(res.photos.slice(0, 8)))
        .catch(() => setSimilar([]));
    }
  }, [photo?.id, reloadFaces]);

  const goDelta = useCallback(
    (delta: number) => {
      if (!photos.length || idx < 0) return;
      const next = Math.max(0, Math.min(photos.length - 1, idx + delta));
      openLoupe(photos[next].id);
    },
    [photos, idx, openLoupe]
  );

  const actAndMaybeAdvance = useCallback(
    (patch: { rating?: number; flag?: 'none' | 'pick' | 'reject' }) => {
      if (!photo) return;
      void updatePhotoOptimistic(photo.id, patch);
      if (autoAdvance && idx < photos.length - 1) {
        goDelta(1);
      }
    },
    [photo, updatePhotoOptimistic, autoAdvance, idx, photos.length, goDelta]
  );

  useEffect(() => {
    if (!photo) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        if (e.key === 'Escape' && taggingFaceId) {
          e.preventDefault();
          setTaggingFaceId(null);
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        if (taggingFaceId) {
          setTaggingFaceId(null);
        } else {
          openLoupe(null);
        }
      } else if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        openLoupe(null);
      } else if (e.key === 'ArrowRight' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        goDelta(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        goDelta(-1);
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        actAndMaybeAdvance({ flag: photo.flag === 'pick' ? 'none' : 'pick' });
      } else if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        actAndMaybeAdvance({ flag: photo.flag === 'reject' ? 'none' : 'reject' });
      } else if (e.key === 'u' || e.key === 'U') {
        e.preventDefault();
        actAndMaybeAdvance({ flag: 'none' });
      } else if (e.key >= '0' && e.key <= '5') {
        e.preventDefault();
        actAndMaybeAdvance({ rating: Number(e.key) });
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        toggleInspector();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        const nextPhoto = photos[idx + 1] || photos[idx - 1];
        if (nextPhoto) openCompare([photo.id, nextPhoto.id]);
      } else if (e.key === 'A' && e.shiftKey) {
        e.preventDefault();
        toggleAutoAdvance();
      } else if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        setZoomed((z) => !z);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setShowFaces((s) => !s);
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        void handleRotate(e.shiftKey ? -90 : 90);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photo, idx, photos, taggingFaceId, openLoupe, goDelta, actAndMaybeAdvance, toggleInspector, openCompare, toggleAutoAdvance, handleRotate]);

  if (!photo) return null;

  const saveMeta = () => {
    if (titleDraft !== photo.title || captionDraft !== photo.caption) {
      void updatePhotoOptimistic(photo.id, { title: titleDraft, caption: captionDraft });
      showToast('Saved title & caption');
    }
  };

  const handleAddToCollection = async (colId: string, colTitle: string) => {
    setColDropdown(false);
    await api.addPhotosToCollection(colId, [photo.id]);
    await refreshSummary();
    showToast(`Added to "${colTitle}"`);
  };

  const handleAssignFace = async (faceId: string, name: string) => {
    const clean = name.trim();
    if (!clean) return;
    await api.assignFace(faceId, { new_person_name: clean });
    setTaggingFaceId(null);
    setFaceNameDraft('');
    setNamedPeople((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    reloadFaces(photo.id);
    await refreshSummary();
    showToast(`Tagged face as "${clean}"`);
  };

  const handleDismissFace = async (faceId: string) => {
    await api.assignFace(faceId, { dismiss: true });
    setTaggingFaceId(null);
    reloadFaces(photo.id);
    await refreshSummary();
    showToast('Dismissed false face detection');
  };

  const filmstripStart = Math.max(0, idx - 8);
  const filmstripSlice = photos.slice(filmstripStart, filmstripStart + 18);

  return (
    <div data-loupe-root className="fixed inset-0 z-50 bg-[#08090c] flex flex-col">
      {/* Top Triage Toolbar */}
      <div className="h-13 px-4 border-b border-white/[0.08] bg-[#0e1015] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => openLoupe(null)}
            className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Grid (G)
          </button>
          <span className="text-sm font-medium text-zinc-100 truncate">{photo.title || photo.filename}</span>
          <span className="text-xs text-zinc-500 tabular-nums shrink-0">
            {idx + 1} / {photos.length.toLocaleString()}
          </span>
        </div>

        {/* Center Triage Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => actAndMaybeAdvance({ flag: photo.flag === 'pick' ? 'none' : 'pick' })}
            className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              photo.flag === 'pick'
                ? 'bg-emerald-500 text-zinc-950'
                : 'bg-white/[0.07] text-zinc-300 hover:bg-emerald-500/20 hover:text-emerald-300'
            }`}
          >
            <Check className="w-3.5 h-3.5 stroke-[2.6]" /> Pick (P)
          </button>
          <button
            onClick={() => actAndMaybeAdvance({ flag: photo.flag === 'reject' ? 'none' : 'reject' })}
            className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              photo.flag === 'reject'
                ? 'bg-rose-500 text-white'
                : 'bg-white/[0.07] text-zinc-300 hover:bg-rose-500/20 hover:text-rose-300'
            }`}
          >
            <X className="w-3.5 h-3.5 stroke-[2.6]" /> Reject (X)
          </button>

          <div className="flex items-center gap-0.5 px-2 py-1 rounded-lg bg-white/[0.05]">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                onClick={() => actAndMaybeAdvance({ rating: photo.rating === star ? 0 : star })}
                className="p-0.5 cursor-pointer"
                title={`Rate ${star} stars`}
              >
                <Star
                  className={`w-4 h-4 transition ${
                    star <= photo.rating ? 'text-amber-400 fill-amber-400' : 'text-zinc-600 hover:text-zinc-400'
                  }`}
                />
              </button>
            ))}
          </div>
        </div>

        {/* Right Utility Controls */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={toggleAutoAdvance}
            className={`px-2.5 py-1 rounded-lg text-xs flex items-center gap-1 border transition cursor-pointer ${
              autoAdvance
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-white/[0.05] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
            }`}
            title="Auto-advance to next photo after rating/flagging (Shift+A)"
          >
            <FastForward className="w-3.5 h-3.5" /> Auto
          </button>

          <button
            onClick={() => openSlideshow(photos, idx)}
            className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-amber-500/20 hover:text-amber-300 border border-white/[0.08] text-xs text-zinc-300 flex items-center gap-1 cursor-pointer"
            title="Start Slideshow from this photo"
          >
            <Play className="w-3 h-3 fill-current" /> Play
          </button>

          <button
            onClick={() => {
              const next = photos[idx + 1] || photos[idx - 1];
              if (next) openCompare([photo.id, next.id]);
            }}
            className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-xs text-zinc-300 flex items-center gap-1 cursor-pointer"
            title="Compare side-by-side with next photo (C)"
          >
            <Columns2 className="w-3.5 h-3.5" /> Compare
          </button>

          <div className="relative">
            <button
              onClick={() => setColDropdown((v) => !v)}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-xs font-medium text-amber-200 flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Showcase
            </button>
            {colDropdown && (
              <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-[#181b22] border border-white/15 shadow-2xl p-1.5 z-50">
                {(summary?.collections || []).length === 0 ? (
                  <div className="px-2.5 py-2 text-xs text-zinc-400">Create a Showcase in the sidebar first.</div>
                ) : (
                  summary?.collections.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => void handleAddToCollection(c.id, c.title)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-white/10 cursor-pointer"
                    >
                      {c.title}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {photo.media_type === 'photo' && (
            <div className="flex items-center gap-0.5 bg-white/[0.05] border border-white/[0.08] rounded-lg p-0.5">
              <button
                disabled={rotating}
                onClick={() => void handleRotate(-90)}
                className="p-1 rounded hover:bg-white/[0.12] disabled:opacity-40 text-zinc-300 cursor-pointer"
                title="Rotate Left 90° (Shift+R)"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                disabled={rotating}
                onClick={() => void handleRotate(90)}
                className="p-1 rounded hover:bg-white/[0.12] disabled:opacity-40 text-zinc-300 cursor-pointer"
                title="Rotate Right 90° (R)"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {faces.length > 0 && (
            <button
              onClick={() => setShowFaces((s) => !s)}
              className={`px-2 py-1 rounded-lg border text-xs flex items-center gap-1 transition cursor-pointer ${
                showFaces
                  ? 'bg-sky-500/20 border-sky-500/40 text-sky-200'
                  : 'bg-white/[0.05] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
              }`}
              title="Toggle Face Boxes (F)"
            >
              <ScanFace className="w-3.5 h-3.5" /> {faces.length}
            </button>
          )}

          <button
            onClick={() => setZoomed((z) => !z)}
            className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.11] text-zinc-300 cursor-pointer"
            title="Toggle 100% Zoom (Z)"
          >
            {zoomed ? <ZoomOut className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
          </button>

          <button
            onClick={toggleInspector}
            className={`p-1.5 rounded-lg border transition cursor-pointer ${
              showInspector
                ? 'bg-white/15 border-white/20 text-zinc-100'
                : 'bg-white/[0.05] border-white/[0.08] text-zinc-400'
            }`}
            title="Toggle Inspector (I)"
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Canvas + Inspector */}
      <div className="flex-1 flex min-h-0">
        <div className="flex-1 relative flex items-center justify-center overflow-auto bg-[#06070a] p-4">
          {idx > 0 && (
            <button
              onClick={() => goDelta(-1)}
              className="fixed left-4 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-zinc-200 flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {idx < photos.length - 1 && (
            <button
              onClick={() => goDelta(1)}
              className={`fixed top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-zinc-200 flex items-center justify-center cursor-pointer ${
                showInspector ? 'right-[336px]' : 'right-4'
              }`}
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}

          {photo.media_type === 'video' ? (
            <video
              key={photo.id}
              src={photo.original_url}
              controls
              className="max-w-full max-h-full rounded shadow-2xl"
            />
          ) : (
            <div className="relative inline-flex items-center justify-center max-w-full max-h-full">
              <img
                key={photo.id}
                src={zoomed ? photo.original_url : photo.preview_url}
                alt={photo.title}
                onClick={() => {
                  if (taggingFaceId) {
                    setTaggingFaceId(null);
                  } else {
                    setZoomed((z) => !z);
                  }
                }}
                className={
                  zoomed
                    ? 'max-w-none cursor-zoom-out shadow-2xl block'
                    : 'max-w-full max-h-[calc(100vh-160px)] object-contain cursor-zoom-in rounded shadow-2xl block'
                }
              />
              {showFaces && !zoomed && faces.map((face) => {
                const isEditing = taggingFaceId === face.id;
                const openAbove = face.bbox_y + face.bbox_h > 0.72;
                const horizAlign =
                  face.bbox_x < 0.15
                    ? 'left-0'
                    : face.bbox_x + face.bbox_w > 0.85
                    ? 'right-0'
                    : 'left-1/2 -translate-x-1/2';
                return (
                  <div
                    key={face.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setTaggingFaceId(face.id);
                      setFaceNameDraft(face.person_name || '');
                    }}
                    style={{
                      left: `${face.bbox_x * 100}%`,
                      top: `${face.bbox_y * 100}%`,
                      width: `${face.bbox_w * 100}%`,
                      height: `${face.bbox_h * 100}%`,
                    }}
                    className={`absolute rounded-lg border-2 transition cursor-pointer group/face ${
                      isEditing
                        ? 'border-amber-300 ring-2 ring-amber-400/50 z-30'
                        : face.person_name
                        ? 'border-sky-400/80 hover:border-sky-300 z-10'
                        : 'border-amber-400/75 hover:border-amber-300 z-10'
                    }`}
                    title={face.person_name ? `${face.person_name} (click to edit)` : 'Click to name this face'}
                  >
                    {isEditing ? (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className={`absolute ${horizAlign} z-40 w-56 p-2 rounded-xl bg-[#141720]/98 backdrop-blur-xl border border-amber-400/50 shadow-2xl ${
                          openAbove ? 'bottom-full mb-2' : 'top-full mt-2'
                        }`}
                      >
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleAssignFace(face.id, faceNameDraft);
                          }}
                          className="space-y-1.5"
                        >
                          <input
                            autoFocus
                            list="lumina-people-names"
                            value={faceNameDraft}
                            onChange={(e) => setFaceNameDraft(e.target.value)}
                            placeholder="Enter person's name..."
                            className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-white/15 focus:border-amber-400 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
                          />
                          <div className="flex items-center justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDismissFace(face.id)}
                              className="px-2 py-1 rounded-md text-[11px] text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                              title="Dismiss false face detection"
                            >
                              Not a face
                            </button>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setTaggingFaceId(null)}
                                className="px-2 py-1 rounded-md text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="px-2.5 py-1 rounded-md bg-amber-400 hover:bg-amber-300 text-zinc-950 text-[11px] font-semibold cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          </div>
                        </form>
                      </div>
                    ) : (
                      <span
                        className={`absolute -bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap px-2 py-0.5 rounded-md text-[11px] font-medium shadow-lg ${
                          face.person_name
                            ? 'bg-sky-500/90 text-zinc-950'
                            : 'bg-black/80 text-amber-300 border border-amber-400/40 hover:bg-amber-400 hover:text-zinc-950 transition'
                        }`}
                      >
                        {face.person_name || '+ Name'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Inspector Sidebar */}
        {showInspector && (
          <aside className="w-80 shrink-0 border-l border-white/[0.08] bg-[#101217] overflow-y-auto p-4 space-y-5">
            {/* AI Quality Breakdown */}
            <section>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mb-2.5 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" /> AI Quality Analysis
              </div>
              <div className="space-y-2.5 bg-white/[0.03] border border-white/[0.07] rounded-xl p-3">
                <ScoreBar label="Curator Score" value={photo.curator_score} accent="amber" />
                <ScoreBar label="AI Aesthetic" value={photo.aesthetic_score} accent="emerald" />
                <ScoreBar label="Sharpness" value={photo.sharpness_score} accent="sky" />
                <ScoreBar label="Exposure & Tone" value={photo.technical_score} accent="violet" />
                {photo.is_blurry && (
                  <div className="text-[11px] text-orange-300 bg-orange-500/10 border border-orange-500/20 rounded-md px-2 py-1">
                    Flagged as soft / potentially blurry
                  </div>
                )}
              </div>
            </section>

            {/* Detected People & Quick Tagging */}
            {faces.length > 0 && (
              <section className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <ScanFace className="w-3.5 h-3.5 text-sky-400" /> People in Photo ({faces.length})
                </div>
                <div className="space-y-2">
                  {faces.map((face) => (
                    <div
                      key={face.id}
                      className="p-2 rounded-xl bg-white/[0.03] border border-white/[0.07] flex items-center gap-2.5"
                    >
                      <img
                        src={face.crop_url}
                        alt=""
                        className="w-10 h-10 rounded-full object-cover border border-white/15 shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        {taggingFaceId === face.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleAssignFace(face.id, faceNameDraft);
                            }}
                            className="flex items-center gap-1"
                          >
                            <input
                              autoFocus
                              list="lumina-people-names"
                              value={faceNameDraft}
                              onChange={(e) => setFaceNameDraft(e.target.value)}
                              placeholder="Type name..."
                              className="w-full px-2 py-1 rounded bg-zinc-900 border border-sky-400/60 text-xs text-zinc-100 focus:outline-none"
                            />
                            <button
                              type="submit"
                              className="px-2 py-1 rounded bg-sky-500 text-zinc-950 text-[11px] font-semibold cursor-pointer"
                            >
                              Save
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-center justify-between gap-1">
                            <button
                              onClick={() => {
                                setTaggingFaceId(face.id);
                                setFaceNameDraft(face.person_name || '');
                              }}
                              className="text-xs font-medium text-left truncate hover:text-sky-300 transition cursor-pointer flex items-center gap-1"
                            >
                              {face.person_name ? (
                                <span className="text-zinc-100">{face.person_name}</span>
                              ) : (
                                <span className="text-amber-300 flex items-center gap-1">
                                  <UserPlus className="w-3 h-3" /> Add Name
                                </span>
                              )}
                            </button>
                            <button
                              onClick={() => void handleDismissFace(face.id)}
                              className="text-zinc-600 hover:text-rose-400 p-0.5 cursor-pointer"
                              title="Not a face (dismiss)"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                        <div className="text-[10px] font-mono text-zinc-500 mt-0.5">
                          Face sharp: {face.face_sharpness !== null ? Math.round(face.face_sharpness) : '—'}/100
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Title & Caption Editor */}
            <section className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Editorial Metadata
              </div>
              <input
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={saveMeta}
                placeholder="Photo title..."
                className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.09] text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
              />
              <textarea
                rows={2}
                value={captionDraft}
                onChange={(e) => setCaptionDraft(e.target.value)}
                onBlur={saveMeta}
                placeholder="Story or showcase caption..."
                className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.09] text-xs text-zinc-200 focus:border-amber-500/50 focus:outline-none resize-none"
              />
            </section>

            {/* EXIF & Details */}
            <section className="space-y-2 text-xs">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5" /> Camera & File Info
              </div>
              <div className="bg-white/[0.03] border border-white/[0.07] rounded-xl p-3 space-y-1.5 text-zinc-300 font-mono text-[11px]">
                <div className="flex justify-between gap-2 items-center">
                  <span className="text-zinc-500">Captured</span>
                  {photo.taken_at ? (
                    <button
                      onClick={() => browseAroundTime(photo.taken_at!, photo.id, 48)}
                      className="text-amber-300 hover:text-amber-200 underline decoration-dotted underline-offset-2 flex items-center gap-1 cursor-pointer transition"
                      title="Browse photos before & after this date/time"
                    >
                      <CalendarClock className="w-3 h-3 shrink-0" />
                      <span>{photo.taken_at.replace('T', ' ')}</span>
                    </button>
                  ) : (
                    <span>—</span>
                  )}
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500">Dimensions</span>
                  <span>{photo.width && photo.height ? `${photo.width} × ${photo.height}` : '—'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500">Size</span>
                  <span>{(photo.file_size / (1024 * 1024)).toFixed(2)} MB</span>
                </div>
                {photo.camera_model && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Camera</span>
                    <span className="truncate max-w-[160px]">{photo.camera_model}</span>
                  </div>
                )}
                {photo.exif.FocalLength && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Settings</span>
                    <span>
                      {Math.round(Number(photo.exif.FocalLength))}mm
                      {photo.exif.FNumber ? ` · f/${photo.exif.FNumber}` : ''}
                      {photo.exif.ISOSpeedRatings ? ` · ISO ${photo.exif.ISOSpeedRatings}` : ''}
                    </span>
                  </div>
                )}
                {photo.lat !== null && photo.lon !== null && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500 flex items-center gap-1">
                      <MapPin className="w-3 h-3" /> GPS
                    </span>
                    <span>
                      {photo.lat.toFixed(4)}, {photo.lon.toFixed(4)}
                    </span>
                  </div>
                )}
                {photo.album_titles.length > 0 && (
                  <div className="pt-1 border-t border-white/[0.06] font-sans text-[11px] text-zinc-400">
                    Albums: {photo.album_titles.join(', ')}
                  </div>
                )}
              </div>
            </section>

            {/* Mini Location Map & Reverse-Geocoded City/Address */}
            {photo.lat !== null && photo.lon !== null && !(photo.lat === 0 && photo.lon === 0) ? (
              <MiniLocationMap photoId={photo.id} lat={photo.lat} lon={photo.lon} />
            ) : (
              <section className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-zinc-600" /> Location
                </div>
                <div className="px-3 py-2.5 rounded-xl bg-white/[0.02] border border-white/[0.06] text-[11px] text-zinc-500">
                  No GPS coordinates recorded for this item.
                </div>
              </section>
            )}

            {/* Visually Similar (CLIP) */}
            {similar.length > 0 && (
              <section>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mb-2">
                  Visually Similar (CLIP)
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {similar.map((sp) => (
                    <button
                      key={sp.id}
                      onClick={() => openCompare([photo.id, sp.id])}
                      className="aspect-square rounded overflow-hidden border border-white/10 hover:border-amber-400 transition cursor-pointer"
                      title={`Compare with ${sp.title} (${Math.round((sp.similarity ?? 0) * 100)}% match)`}
                    >
                      <img src={sp.thumb_url} alt={sp.title} className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              </section>
            )}
          </aside>
        )}
      </div>

      {/* Bottom Filmstrip */}
      <div className="h-20 px-4 border-t border-white/[0.08] bg-[#0e1015] flex items-center justify-center gap-1.5 overflow-x-auto">
        {filmstripSlice.map((fp) => {
          const active = fp.id === photo.id;
          return (
            <button
              key={fp.id}
              onClick={() => openLoupe(fp.id)}
              className={`h-14 w-14 shrink-0 rounded-md overflow-hidden border-2 transition cursor-pointer ${
                active
                  ? 'border-amber-400 scale-105'
                  : fp.flag === 'pick'
                  ? 'border-emerald-500/60 opacity-80 hover:opacity-100'
                  : fp.flag === 'reject'
                  ? 'border-rose-500/40 opacity-35 grayscale hover:opacity-75'
                  : 'border-transparent opacity-60 hover:opacity-100'
              }`}
            >
              <img src={fp.thumb_url} alt="" className="w-full h-full object-cover" />
            </button>
          );
        })}
      </div>
      {/* Shared autocomplete list for face naming (available even when Inspector is closed) */}
      <datalist id="lumina-people-names">
        {Array.from(
          new Set([
            ...namedPeople,
            ...(summary?.people || []).map((p) => p.name.trim()).filter(Boolean),
          ])
        ).map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </div>
  );
};

const ScoreBar: React.FC<{ label: string; value: number | null; accent: 'amber' | 'emerald' | 'sky' | 'violet' }> = ({
  label,
  value,
  accent,
}) => {
  const colorMap = {
    amber: 'bg-amber-400',
    emerald: 'bg-emerald-400',
    sky: 'bg-sky-400',
    violet: 'bg-violet-400',
  };
  return (
    <div>
      <div className="flex justify-between text-[11px] mb-1">
        <span className="text-zinc-400">{label}</span>
        <span className="font-mono text-zinc-200">{value !== null ? `${Math.round(value)}/100` : '—'}</span>
      </div>
      <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
        <div
          className={`h-full ${colorMap[accent]} transition-all`}
          style={{ width: `${value ?? 0}%` }}
        />
      </div>
    </div>
  );
};
