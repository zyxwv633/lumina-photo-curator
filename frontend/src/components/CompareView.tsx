import React, { useEffect, useState } from 'react';
import { Award, Check, RotateCcw, Star, X, ZoomIn, ZoomOut } from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore } from '../store/useStudioStore';
import type { Photo } from '../types';

export const CompareView: React.FC = () => {
  const { compareIds, closeCompare, photos, refreshPhotos, refreshSummary, showToast } = useStudioStore();
  const [items, setItems] = useState<Photo[]>([]);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });

  useEffect(() => {
    if (!compareIds.length) {
      setItems([]);
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const found = compareIds
      .map((id) => photos.find((p) => p.id === id))
      .filter((p): p is Photo => Boolean(p));
    setItems(found);
    setZoom(1);
    setPan({ x: 0, y: 0 });

    // If any compared IDs aren't in the current filtered grid, fetch them directly
    const missing = compareIds.filter((id) => !found.some((p) => p.id === id));
    if (missing.length) {
      Promise.all(missing.map((id) => fetch(`/api/photos/${id}`).then((r) => (r.ok ? r.json() : null))))
        .then((fetched) => {
          const merged = compareIds
            .map((id) => found.find((p) => p.id === id) || fetched.find((p) => p && p.id === id))
            .filter((p): p is Photo => Boolean(p));
          setItems(merged);
        })
        .catch(() => {});
    }
  }, [compareIds, photos]);

  useEffect(() => {
    if (!compareIds.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCompare();
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(4, z + 0.5));
      else if (e.key === '-') setZoom((z) => Math.max(1, z - 0.5));
      else if (e.key === '0') {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [compareIds.length, closeCompare]);

  if (!compareIds.length) return null;

  const pickWinner = async (winner: Photo) => {
    const losers = items.filter((p) => p.id !== winner.id).map((p) => p.id);
    await api.updatePhoto(winner.id, { flag: 'pick', rating: Math.max(winner.rating, 4) });
    if (losers.length) {
      await api.batchUpdatePhotos({ photo_ids: losers, flag: 'reject' });
    }
    showToast(`Picked "${winner.title || winner.filename}" and rejected ${losers.length} other(s)`);
    await Promise.all([refreshPhotos(), refreshSummary()]);
    closeCompare();
  };

  const bestScore = Math.max(...items.map((p) => p.curator_score ?? 0), 0);

  return (
    <div className="fixed inset-0 z-50 bg-[#07080b] flex flex-col select-none">
      {/* Header */}
      <div className="h-13 px-4 border-b border-white/[0.08] bg-[#0e1015] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="text-sm font-semibold text-zinc-100">
            Synced Compare ({items.length} frames)
          </span>
          <span className="text-xs text-zinc-500">
            Zoom & drag any image to inspect focus across all frames together
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
            className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
            title="Zoom Out (-)"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono text-zinc-300 w-12 text-center">{Math.round(zoom * 100)}%</span>
          <button
            onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
            className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
            title="Zoom In (+)"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-zinc-300 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
          <button
            onClick={closeCompare}
            className="ml-2 px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-zinc-100 flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" /> Close (Esc)
          </button>
        </div>
      </div>

      {/* Synced Frames Grid */}
      <div
        className={`flex-1 grid gap-2 p-3 min-h-0 ${
          items.length <= 2 ? 'grid-cols-2' : items.length === 3 ? 'grid-cols-3' : 'grid-cols-2 grid-rows-2'
        }`}
        onMouseUp={() => setDragging(false)}
        onMouseLeave={() => setDragging(false)}
      >
        {items.map((p) => {
          const isBest = bestScore > 0 && (p.curator_score ?? 0) === bestScore;
          return (
            <div
              key={p.id}
              className={`relative rounded-xl overflow-hidden bg-[#101218] border flex flex-col min-h-0 ${
                isBest ? 'border-amber-400/60' : 'border-white/10'
              }`}
            >
              {/* Synced pan/zoom viewport */}
              <div
                className={`flex-1 relative overflow-hidden flex items-center justify-center ${
                  zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                }`}
                onClick={() => {
                  if (zoom === 1) setZoom(2);
                }}
                onMouseDown={(e) => {
                  if (zoom <= 1) return;
                  setDragging(true);
                  setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
                }}
                onMouseMove={(e) => {
                  if (!dragging) return;
                  setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
                }}
              >
                <img
                  src={p.preview_url}
                  alt={p.title}
                  draggable={false}
                  style={{
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    transition: dragging ? 'none' : 'transform 120ms ease-out',
                  }}
                  className="max-w-full max-h-full object-contain"
                />

                {isBest && (
                  <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-amber-400 text-zinc-950 text-[11px] font-bold flex items-center gap-1 shadow-lg">
                    <Award className="w-3.5 h-3.5" /> AI Recommended
                  </div>
                )}
              </div>

              {/* Footer metrics & Pick Winner button */}
              <div className="px-3.5 py-2.5 bg-[#13161d] border-t border-white/[0.08] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-100 truncate">{p.title || p.filename}</div>
                  <div className="text-[11px] font-mono text-zinc-400 flex items-center gap-2.5 mt-0.5">
                    <span>Curator: <strong className="text-amber-300">{p.curator_score !== null ? p.curator_score.toFixed(1) : '—'}</strong></span>
                    <span>Sharp: <strong className="text-sky-300">{p.sharpness_score !== null ? p.sharpness_score.toFixed(1) : '—'}</strong></span>
                    {p.aesthetic_score !== null && (
                      <span>Aesthetic: <strong className="text-emerald-300">{p.aesthetic_score.toFixed(1)}</strong></span>
                    )}
                    {p.width && p.height && <span className="text-zinc-500">{p.width}×{p.height}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {p.rating > 0 && (
                    <span className="text-xs text-amber-400 flex items-center mr-1">
                      {p.rating}
                      <Star className="w-3 h-3 fill-current ml-0.5" />
                    </span>
                  )}
                  <button
                    onClick={() => void pickWinner(p)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold flex items-center gap-1 transition cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5 stroke-[2.8]" /> Pick Winner
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
