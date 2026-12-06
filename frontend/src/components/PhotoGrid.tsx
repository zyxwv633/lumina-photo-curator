import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Check,
  Columns2,
  Copy,
  Film,
  FolderPlus,
  Play,
  Sparkles,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore } from '../store/useStudioStore';
import type { Photo } from '../types';

function scoreBadgeColor(score: number): string {
  if (score >= 76) return 'bg-emerald-500/85 text-zinc-950';
  if (score >= 58) return 'bg-amber-400/85 text-zinc-950';
  return 'bg-zinc-800/85 text-zinc-200';
}

export const PhotoGrid: React.FC = () => {
  const {
    photos,
    totalPhotos,
    loadingPhotos,
    loadingMore,
    loadMorePhotos,
    thumbSize,
    showScoreBadges,
    aroundTime,
    selectedIds,
    toggleSelect,
    clearSelection,
    openLoupe,
    openCompare,
    openSlideshow,
    updatePhotoOptimistic,
    batchUpdateSelected,
    summary,
    setImportModal,
    trackJob,
    showToast,
  } = useStudioStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1100);
  const [collectionMenuOpen, setCollectionMenuOpen] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const gap = 12;
  const cols = Math.max(2, Math.floor((width - 24 + gap) / (thumbSize + gap)));
  const cardWidth = Math.floor((width - 24 - gap * (cols - 1)) / cols);
  const cardHeight = Math.round(cardWidth * 0.78);
  const rowCount = Math.ceil(photos.length / cols);

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => containerRef.current,
    estimateSize: () => cardHeight + gap,
    overscan: 4,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [cardHeight, cols, virtualizer]);

  // Center the virtualized grid on the anchor photo when browsing around a specific date/time
  const lastCenteredAnchorRef = useRef<string | null>(null);
  useEffect(() => {
    const anchorId = aroundTime?.anchorPhotoId ?? null;
    if (!anchorId) {
      lastCenteredAnchorRef.current = null;
      return;
    }
    const key = `${anchorId}:${aroundTime?.windowHours}`;
    if (lastCenteredAnchorRef.current === key || !photos.length) return;
    const idx = photos.findIndex((p) => p.id === anchorId);
    if (idx >= 0) {
      lastCenteredAnchorRef.current = key;
      const rowIdx = Math.floor(idx / cols);
      window.requestAnimationFrame(() => {
        virtualizer.scrollToIndex(rowIdx, { align: 'center' });
      });
    }
  }, [aroundTime?.anchorPhotoId, aroundTime?.windowHours, photos, cols, virtualizer]);

  const vItems = virtualizer.getVirtualItems();
  useEffect(() => {
    const last = vItems[vItems.length - 1];
    if (!last) return;
    if (last.index >= rowCount - 6 && photos.length < totalPhotos && !loadingMore) {
      void loadMorePhotos();
    }
  }, [vItems, rowCount, photos.length, totalPhotos, loadingMore, loadMorePhotos]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const handleQuickConnectFlickr = async () => {
    try {
      const info = await api.getSources();
      if (!info.detected_flickr_archive.available) {
        setImportModal(true);
        return;
      }
      const res = await api.createSource({
        type: 'flickr_archive',
        path: info.detected_flickr_archive.path,
        name: 'Organized Flickr Archive',
      });
      trackJob(res.job);
      showToast('Importing your organized Flickr archive...');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Failed to connect archive');
    }
  };

  if (!loadingPhotos && photos.length === 0) {
    const hasAnyPhotos = (summary?.counts.total ?? 0) > 0;
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="max-w-lg text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center">
            <Sparkles className="w-7 h-7 text-amber-400" />
          </div>
          <h2 className="text-xl font-semibold text-zinc-100">
            {hasAnyPhotos ? 'No photos match these filters' : 'Welcome to Lumina Curation Studio'}
          </h2>
          <p className="text-sm text-zinc-400 leading-relaxed">
            {hasAnyPhotos
              ? 'Try clearing your search query, lowering the minimum star rating, or switching back to All Photos.'
              : 'Import a Google Takeout export, pull directly from the Google Photos Picker API, or index your existing organized Flickr archive right now.'}
          </p>
          {!hasAnyPhotos && (
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                onClick={handleQuickConnectFlickr}
                className="px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center gap-2 transition cursor-pointer"
              >
                <FolderPlus className="w-4 h-4" /> Index Existing Organized Archive
              </button>
              <button
                onClick={() => setImportModal(true)}
                className="px-4 py-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.13] border border-white/[0.1] text-zinc-100 font-medium text-sm flex items-center gap-2 transition cursor-pointer"
              >
                <Upload className="w-4 h-4" /> Google Takeout / Picker API
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 relative overflow-hidden flex flex-col">
      <div ref={containerRef} className="flex-1 overflow-y-auto px-3 py-3">
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualizer.getVirtualItems().map((vRow) => {
            const start = vRow.index * cols;
            const rowPhotos = photos.slice(start, start + cols);
            return (
              <div
                key={vRow.key}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${cardHeight}px`,
                  transform: `translateY(${vRow.start}px)`,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                  gap: `${gap}px`,
                }}
              >
                {rowPhotos.map((photo) => (
                  <PhotoCard
                    key={photo.id}
                    photo={photo}
                    selected={selectedSet.has(photo.id)}
                    isAnchor={aroundTime?.anchorPhotoId === photo.id}
                    showScore={showScoreBadges}
                    onSelect={(e) => toggleSelect(photo.id, e.shiftKey)}
                    onOpen={() => openLoupe(photo.id)}
                    onQuickFlag={(flag) => void updatePhotoOptimistic(photo.id, { flag })}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>

      {/* Floating Multi-Select Batch Action Bar */}
      {selectedIds.length > 0 && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100%-1.5rem)] px-3.5 py-2 rounded-2xl bg-[#161920]/95 backdrop-blur-xl border border-white/15 shadow-2xl flex flex-wrap items-center justify-center gap-2">
          <span className="text-xs font-semibold text-zinc-200 tabular-nums pr-2 border-r border-white/10">
            {selectedIds.length} selected
          </span>

          <button
            onClick={() => void batchUpdateSelected({ flag: 'pick' })}
            className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" /> Pick (P)
          </button>

          <button
            onClick={() => void batchUpdateSelected({ flag: 'reject' })}
            className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" /> Reject (X)
          </button>

          <div className="flex items-center gap-0.5 px-1">
            {[1, 2, 3, 4, 5].map((r) => (
              <button
                key={r}
                onClick={() => void batchUpdateSelected({ rating: r })}
                className="p-1 text-zinc-400 hover:text-amber-400 transition cursor-pointer"
                title={`Rate all ${r} stars`}
              >
                <Star className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>

          {selectedIds.length >= 2 && selectedIds.length <= 4 && (
            <button
              onClick={() => openCompare(selectedIds)}
              className="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <Columns2 className="w-3.5 h-3.5" /> Compare
            </button>
          )}

          <button
            onClick={() => {
              const selSet = new Set(selectedIds);
              openSlideshow(photos.filter((p) => selSet.has(p.id)), 0);
            }}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-100 text-xs font-medium flex items-center gap-1 cursor-pointer"
            title="Play slideshow of selected photos"
          >
            <Play className="w-3 h-3 fill-current" /> Slideshow
          </button>

          {/* Add to Showcase Collection */}
          <div className="relative">
            <button
              onClick={() => setCollectionMenuOpen((o) => !o)}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-medium cursor-pointer"
            >
              + Showcase
            </button>
            {collectionMenuOpen && (
              <div className="absolute bottom-full mb-2 right-0 w-52 rounded-xl bg-[#181b22] border border-white/15 shadow-2xl p-1.5 z-40">
                {(summary?.collections || []).length === 0 ? (
                  <div className="px-2.5 py-2 text-xs text-zinc-400">
                    Create a Showcase in the sidebar first.
                  </div>
                ) : (
                  summary?.collections.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => {
                        setCollectionMenuOpen(false);
                        void batchUpdateSelected({ add_to_collection_id: c.id });
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-white/10 transition cursor-pointer"
                    >
                      {c.title}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <button
            onClick={clearSelection}
            className="p-1 text-zinc-500 hover:text-zinc-200 cursor-pointer"
            title="Clear selection"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

const PhotoCard: React.FC<{
  photo: Photo;
  selected: boolean;
  isAnchor?: boolean;
  showScore: boolean;
  onSelect: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onQuickFlag: (flag: 'none' | 'pick' | 'reject') => void;
}> = React.memo(({ photo, selected, isAnchor, showScore, onSelect, onOpen, onQuickFlag }) => {
  const isRejected = photo.flag === 'reject';
  const isPicked = photo.flag === 'pick';

  return (
    <div
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) {
          onSelect(e);
        } else {
          onOpen();
        }
      }}
      className={`group relative rounded-lg overflow-hidden bg-[#15181f] border transition cursor-pointer select-none ${
        selected
          ? 'border-amber-400 ring-2 ring-amber-400/50'
          : isAnchor
          ? 'border-violet-400 ring-2 ring-violet-400/65'
          : isPicked
          ? 'border-emerald-500/45'
          : 'border-white/[0.06] hover:border-white/25'
      }`}
    >
      <img
        src={photo.thumb_url}
        alt={photo.title}
        loading="lazy"
        decoding="async"
        style={
          photo.focal_x !== undefined && photo.focal_y !== undefined
            ? { objectPosition: `${Math.round(photo.focal_x * 100)}% ${Math.round(photo.focal_y * 100)}%` }
            : undefined
        }
        className={`w-full h-full object-cover transition duration-200 ${
          isRejected ? 'opacity-35 grayscale' : 'group-hover:scale-[1.02]'
        }`}
      />

      {/* Top-left selection checkbox */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          onSelect(e);
        }}
        className={`absolute top-2 left-2 w-5 h-5 rounded-md flex items-center justify-center border transition cursor-pointer ${
          selected
            ? 'bg-amber-400 border-amber-400 text-zinc-950 opacity-100'
            : 'bg-black/50 border-white/30 text-transparent opacity-0 group-hover:opacity-100'
        }`}
        title="Select (Shift+Click for range)"
      >
        <Check className="w-3.5 h-3.5 stroke-[3]" />
      </button>

      {/* Top-right badges */}
      <div className="absolute top-2 right-2 flex items-center gap-1">
        {isAnchor && (
          <span className="px-1.5 py-0.5 rounded bg-violet-500 text-white text-[10px] font-bold shadow">
            Anchor
          </span>
        )}
        {photo.media_type === 'video' && (
          <span className="px-1.5 py-0.5 rounded bg-black/70 text-zinc-200 text-[10px] flex items-center gap-0.5">
            <Film className="w-3 h-3" />
          </span>
        )}
        {photo.dup_group_size > 1 && (
          <span
            className="px-1.5 py-0.5 rounded bg-violet-600/85 text-white text-[10px] font-semibold flex items-center gap-0.5"
            title={`In burst/duplicate stack of ${photo.dup_group_size}`}
          >
            <Copy className="w-2.5 h-2.5" /> {photo.dup_group_size}
          </span>
        )}
        {showScore && photo.curator_score !== null && (
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums shadow ${scoreBadgeColor(
              photo.curator_score
            )}`}
            title={`Curator Score ${photo.curator_score.toFixed(1)} (Sharpness ${
              photo.sharpness_score !== null ? photo.sharpness_score.toFixed(1) : '—'
            }${photo.aesthetic_score !== null ? `, Aesthetic ${photo.aesthetic_score.toFixed(1)}` : ''})`}
          >
            {Math.round(photo.curator_score)}
          </span>
        )}
      </div>

      {/* Bottom hover quick-triage & rating strip */}
      <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-end justify-between">
        <div className="flex items-center gap-1">
          {isPicked && (
            <span className="w-4 h-4 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center">
              <Check className="w-2.5 h-2.5 stroke-[3]" />
            </span>
          )}
          {isRejected && (
            <span className="w-4 h-4 rounded-full bg-rose-500 text-white flex items-center justify-center">
              <X className="w-2.5 h-2.5 stroke-[3]" />
            </span>
          )}
          {photo.distance_km !== null && photo.distance_km !== undefined && (
            <span className="px-1.5 py-0.5 rounded bg-black/75 border border-emerald-500/35 text-[10px] font-mono text-emerald-300">
              {photo.distance_km < 0.05
                ? '0m'
                : photo.distance_km < 1
                ? `${Math.round(photo.distance_km * 1000)}m`
                : `${photo.distance_km < 10 ? photo.distance_km.toFixed(1) : Math.round(photo.distance_km)}km`}
            </span>
          )}
          {photo.rating > 0 && (
            <div className="flex items-center">
              {Array.from({ length: photo.rating }).map((_, i) => (
                <Star key={i} className="w-3 h-3 text-amber-400 fill-amber-400" />
              ))}
            </div>
          )}
        </div>

        {/* Hover Pick/Reject buttons */}
        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onQuickFlag(isPicked ? 'none' : 'pick');
            }}
            className={`p-1 rounded-md transition cursor-pointer ${
              isPicked
                ? 'bg-emerald-500 text-zinc-950'
                : 'bg-black/60 text-zinc-200 hover:bg-emerald-500 hover:text-zinc-950'
            }`}
            title="Pick (P)"
          >
            <Check className="w-3 h-3 stroke-[2.8]" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onQuickFlag(isRejected ? 'none' : 'reject');
            }}
            className={`p-1 rounded-md transition cursor-pointer ${
              isRejected
                ? 'bg-rose-500 text-white'
                : 'bg-black/60 text-zinc-200 hover:bg-rose-500 hover:text-white'
            }`}
            title="Reject (X)"
          >
            <X className="w-3 h-3 stroke-[2.8]" />
          </button>
        </div>
      </div>
    </div>
  );
});
