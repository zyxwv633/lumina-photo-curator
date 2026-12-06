import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  Globe,
  Image as ImageIcon,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore } from '../store/useStudioStore';
import type { Collection, ExportResult, Photo } from '../types';

export const ShowcaseStudio: React.FC = () => {
  const { activeCollectionId, refreshSummary, showToast, setNav, openSlideshow } = useStudioStore();
  const [col, setCol] = useState<Collection | null>(null);
  const [loading, setLoading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [exporting, setExporting] = useState(false);

  // Export options
  const [stripGps, setStripGps] = useState(true);
  const [includeExif, setIncludeExif] = useState(true);
  const [maxWidth, setMaxWidth] = useState(2400);
  const [authorName, setAuthorName] = useState('');

  const load = async () => {
    if (!activeCollectionId) return;
    setLoading(true);
    try {
      const data = await api.getCollection(activeCollectionId);
      setCol(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [activeCollectionId]);

  if (!activeCollectionId || (!col && !loading)) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-zinc-500">
        Select or create a Showcase gallery in the sidebar.
      </div>
    );
  }

  if (!col) return null;

  const photos = col.photos || [];

  const handleMetaUpdate = async (patch: Partial<Collection>) => {
    const updated = await api.updateCollection(col.id, patch);
    setCol(updated);
    await refreshSummary();
  };

  const handleAddAllPicked = async () => {
    const picked = await api.queryPhotos({ view: 'picked', sort: 'curator_desc', limit: 200 });
    if (!picked.photos.length) {
      showToast('No Picked photos yet — press P on your favorites first!');
      return;
    }
    const updated = await api.addPhotosToCollection(
      col.id,
      picked.photos.map((p) => p.id)
    );
    setCol(updated);
    await refreshSummary();
    showToast(`Added ${picked.photos.length} Picked photos to "${col.title}"`);
  };

  const handleAddTopAI = async () => {
    const top = await api.queryPhotos({ view: 'all', sort: 'curator_desc', limit: 24 });
    const ids = top.photos.filter((p) => p.flag !== 'reject' && p.media_type === 'photo').map((p) => p.id);
    if (!ids.length) return;
    const updated = await api.addPhotosToCollection(col.id, ids);
    setCol(updated);
    await refreshSummary();
    showToast(`Added top ${ids.length} AI-scored photos`);
  };

  const moveItem = async (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= photos.length) return;
    const next = [...photos];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setCol({ ...col, photos: next });
    await api.reorderCollection(
      col.id,
      next.map((p) => p.id)
    );
  };

  const removeItem = async (photoId: string) => {
    const updated = await api.removePhotoFromCollection(col.id, photoId);
    setCol(updated);
    await refreshSummary();
  };

  const updateItemCaption = async (photoId: string, caption: string) => {
    await api.updateCollectionItem(col.id, photoId, { custom_caption: caption });
  };

  const handleDeleteCollection = async () => {
    await api.deleteCollection(col.id);
    await refreshSummary();
    setNav({ mode: 'library', view: 'all', activeCollectionId: null });
    showToast(`Deleted "${col.title}"`);
  };

  const handleRunExport = async () => {
    setExporting(true);
    try {
      const res = await api.exportCollection(col.id, {
        theme: col.theme,
        strip_gps: stripGps,
        include_exif_captions: includeExif,
        max_width: maxWidth,
        author_name: authorName,
      });
      setExportResult(res);
      showToast(`Exported standalone static portfolio (${res.photo_count} photos)!`);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Top Studio Header */}
      <header className="px-6 py-4 border-b border-white/[0.08] bg-[#0e1015] flex flex-wrap items-center justify-between gap-4">
        <div className="flex-1 min-w-[260px] space-y-1">
          <input
            defaultValue={col.title}
            key={`t-${col.id}`}
            onBlur={(e) => {
              if (e.target.value.trim() && e.target.value !== col.title) {
                void handleMetaUpdate({ title: e.target.value.trim() });
              }
            }}
            className="text-lg font-semibold text-zinc-100 bg-transparent border-b border-transparent hover:border-white/15 focus:border-amber-400 focus:outline-none w-full"
          />
          <input
            defaultValue={col.subtitle}
            key={`s-${col.id}`}
            placeholder="Add an editorial subtitle or story intro..."
            onBlur={(e) => {
              if (e.target.value !== col.subtitle) {
                void handleMetaUpdate({ subtitle: e.target.value });
              }
            }}
            className="text-xs text-zinc-400 bg-transparent border-b border-transparent hover:border-white/15 focus:border-amber-400 focus:outline-none w-full"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={col.theme}
            onChange={(e) => void handleMetaUpdate({ theme: e.target.value as Collection['theme'] })}
            className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs text-zinc-200 cursor-pointer"
          >
            <option value="editorial-dark" className="bg-zinc-900">Theme: Editorial Dark</option>
            <option value="gallery-white" className="bg-zinc-900">Theme: Gallery White</option>
            <option value="filmstrip" className="bg-zinc-900">Theme: Minimalist Filmstrip</option>
          </select>

          <button
            onClick={() => void handleAddAllPicked()}
            className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add All Picked
          </button>

          <button
            onClick={() => void handleAddTopAI()}
            className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 text-xs font-medium flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Auto-Fill Top 24 AI
          </button>

          <button
            disabled={photos.length === 0}
            onClick={() => openSlideshow(photos, 0)}
            className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-40 text-amber-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Play Slideshow
          </button>

          <button
            disabled={photos.length === 0}
            onClick={() => setPreviewOpen(true)}
            className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-40 text-zinc-100 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" /> Preview Showcase
          </button>

          <button
            disabled={photos.length === 0}
            onClick={() => {
              setExportResult(null);
              setExportModalOpen(true);
            }}
            className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" /> Export Static Site
          </button>

          <button
            onClick={() => void handleDeleteCollection()}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
            title="Delete Collection"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Curated Photo Sequencer */}
      <div className="flex-1 overflow-y-auto p-6">
        {photos.length === 0 ? (
          <div className="max-w-md mx-auto mt-16 text-center space-y-3">
            <ImageIcon className="w-10 h-10 text-zinc-600 mx-auto" />
            <h3 className="text-base font-medium text-zinc-200">This Showcase is empty</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Mark photos as <strong>Pick (P)</strong> while triaging your library, then click{' '}
              <strong>+ Add All Picked</strong> — or try <strong>Auto-Fill Top 24 AI</strong> to instantly
              assemble a starter gallery.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {photos.map((p, idx) => {
              const isCover = col.cover_photo_id === p.id;
              return (
                <div
                  key={p.id}
                  className={`rounded-xl overflow-hidden bg-[#13161e] border flex flex-col ${
                    isCover ? 'border-amber-400/70' : 'border-white/[0.08]'
                  }`}
                >
                  <div className="relative aspect-[4/3] bg-black/40">
                    <img src={p.thumb_url} alt={p.title} className="w-full h-full object-cover" />
                    <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono text-zinc-200">
                      #{idx + 1}
                    </span>
                    {isCover && (
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-amber-400 text-zinc-950 text-[10px] font-bold">
                        Hero Cover
                      </span>
                    )}
                  </div>
                  <div className="p-3 space-y-2 flex-1 flex flex-col">
                    <div className="text-xs font-medium text-zinc-200 truncate">{p.title || p.filename}</div>
                    <input
                      defaultValue={p.custom_caption || p.caption || ''}
                      placeholder="Showcase caption..."
                      onBlur={(e) => void updateItemCaption(p.id, e.target.value)}
                      className="w-full px-2 py-1 rounded bg-white/[0.04] border border-white/[0.08] text-[11px] text-zinc-300 focus:border-amber-500/50 focus:outline-none"
                    />
                    <div className="pt-1 mt-auto flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        <button
                          disabled={idx === 0}
                          onClick={() => void moveItem(idx, -1)}
                          className="p-1 rounded bg-white/[0.06] hover:bg-white/[0.14] disabled:opacity-30 text-zinc-300 cursor-pointer"
                          title="Move Earlier"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          disabled={idx === photos.length - 1}
                          onClick={() => void moveItem(idx, 1)}
                          className="p-1 rounded bg-white/[0.06] hover:bg-white/[0.14] disabled:opacity-30 text-zinc-300 cursor-pointer"
                          title="Move Later"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center gap-1">
                        {!isCover && (
                          <button
                            onClick={() => void handleMetaUpdate({ cover_photo_id: p.id })}
                            className="px-2 py-1 rounded bg-white/[0.06] hover:bg-amber-500/20 hover:text-amber-300 text-[10px] text-zinc-300 cursor-pointer"
                          >
                            Set Cover
                          </button>
                        )}
                        <button
                          onClick={() => void removeItem(p.id)}
                          className="p-1 rounded text-zinc-500 hover:text-rose-400 cursor-pointer"
                          title="Remove from Showcase"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Interactive Showcase Preview Overlay */}
      {previewOpen && (
        <LiveShowcasePreview collection={col} photos={photos} onClose={() => setPreviewOpen(false)} />
      )}

      {/* One-Click Static Portfolio Export Modal */}
      {exportModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setExportModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[#12151c] border border-white/12 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-100">Export Standalone Static Showcase</h3>
              <button
                onClick={() => setExportModalOpen(false)}
                className="p-1 text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {exportResult ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-emerald-500/12 border border-emerald-500/30 space-y-1.5">
                    <div className="text-sm font-semibold text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4" /> Static Portfolio Ready ({exportResult.photo_count} photos)
                    </div>
                    <div className="text-xs text-zinc-300">
                      Self-contained HTML/CSS/JS + optimized WebP gallery exported to:
                    </div>
                    <code className="block text-[11px] bg-black/50 px-2.5 py-1.5 rounded text-amber-200 break-all">
                      {exportResult.output_dir}
                    </code>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <a
                      href={exportResult.preview_url}
                      target="_blank"
                      rel="noreferrer"
                      className="py-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-100 text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open Live Static Site
                    </a>
                    <a
                      href={exportResult.download_url}
                      download
                      className="py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" /> Download .ZIP Bundle
                    </a>
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Drag-and-drop the exported folder directly into Netlify Drop, Vercel, Cloudflare Pages, or
                    GitHub Pages to publish online in seconds.
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-3 text-xs">
                    <div>
                      <label className="block text-zinc-400 mb-1">Photographer / Byline (optional)</label>
                      <input
                        value={authorName}
                        onChange={(e) => setAuthorName(e.target.value)}
                        placeholder="e.g. Alex's Photography"
                        className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-zinc-100 focus:border-amber-500/50 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-zinc-400 mb-1">Max Lightbox Resolution</label>
                      <select
                        value={maxWidth}
                        onChange={(e) => setMaxWidth(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-zinc-100"
                      >
                        <option value={1800}>1800px WebP (Fastest load)</option>
                        <option value={2400}>2400px WebP (Retina balanced — Recommended)</option>
                        <option value={3200}>3200px WebP (Ultra-high detail)</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 text-zinc-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={stripGps}
                        onChange={(e) => setStripGps(e.target.checked)}
                        className="accent-amber-500"
                      />
                      Strip private GPS & raw EXIF bytes from exported WebP images
                    </label>
                    <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeExif}
                        onChange={(e) => setIncludeExif(e.target.checked)}
                        className="accent-amber-500"
                      />
                      Display clean camera / lens / date captions beneath photos
                    </label>
                  </div>

                  <button
                    disabled={exporting}
                    onClick={() => void handleRunExport()}
                    className="w-full py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm cursor-pointer"
                  >
                    {exporting ? 'Building Optimized WebP Portfolio...' : `Export ${photos.length} Photos`}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const LiveShowcasePreview: React.FC<{
  collection: Collection;
  photos: Photo[];
  onClose: () => void;
}> = ({ collection, photos, onClose }) => {
  const [lbIdx, setLbIdx] = useState<number | null>(null);
  const isLight = collection.theme === 'gallery-white';
  const isFilmstrip = collection.theme === 'filmstrip';
  const cover = photos.find((p) => p.id === collection.cover_photo_id) || photos[0];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lbIdx !== null) setLbIdx(null);
        else onClose();
      } else if (lbIdx !== null && e.key === 'ArrowRight') {
        setLbIdx((lbIdx + 1) % photos.length);
      } else if (lbIdx !== null && e.key === 'ArrowLeft') {
        setLbIdx((lbIdx - 1 + photos.length) % photos.length);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lbIdx, photos.length, onClose]);

  return (
    <div
      className={`fixed inset-0 z-50 overflow-y-auto ${
        isLight ? 'bg-[#fafaf9] text-zinc-900' : 'bg-[#0b0c0f] text-zinc-100'
      }`}
    >
      <button
        onClick={onClose}
        className="fixed top-4 right-4 z-50 px-3 py-1.5 rounded-full bg-black/70 hover:bg-black text-white text-xs font-medium flex items-center gap-1 backdrop-blur cursor-pointer"
      >
        <X className="w-3.5 h-3.5" /> Exit Preview
      </button>

      {/* Hero */}
      <div
        className="relative min-h-[48vh] flex items-end px-8 md:px-16 pb-12 pt-24 bg-cover"
        style={
          cover
            ? {
                backgroundImage: `url(${cover.preview_url})`,
                backgroundPosition: `${Math.round((cover.focal_x ?? 0.5) * 100)}% ${Math.round(
                  (cover.focal_y ?? 0.5) * 100
                )}%`,
              }
            : undefined
        }
      >
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/35 to-black/15" />
        <div className="relative z-10 max-w-3xl text-white">
          <h1 className="text-4xl md:text-5xl font-semibold tracking-tight">{collection.title}</h1>
          {collection.subtitle && <p className="mt-3 text-lg text-white/85">{collection.subtitle}</p>}
          <div className="mt-4 text-xs uppercase tracking-widest text-white/70">
            {photos.length} Curated Photographs
          </div>
        </div>
      </div>

      {/* Gallery */}
      <div className={`max-w-7xl mx-auto px-6 py-12 ${isFilmstrip ? 'max-w-4xl space-y-10' : 'columns-1 sm:columns-2 lg:columns-3 gap-5'}`}>
        {photos.map((p, idx) => (
          <figure
            key={p.id}
            onClick={() => setLbIdx(idx)}
            className={`break-inside-avoid mb-5 rounded-xl overflow-hidden border cursor-pointer transition hover:-translate-y-0.5 ${
              isLight ? 'bg-white border-black/10 shadow-sm' : 'bg-[#14161c] border-white/10'
            }`}
          >
            <img src={p.preview_url} alt={p.title} className="w-full h-auto block" />
            {(p.title || p.custom_caption || p.caption) && (
              <figcaption className="px-4 py-3">
                {p.title && <div className="text-sm font-medium">{p.title}</div>}
                {(p.custom_caption || p.caption) && (
                  <div className={`text-xs mt-0.5 ${isLight ? 'text-zinc-500' : 'text-zinc-400'}`}>
                    {p.custom_caption || p.caption}
                  </div>
                )}
              </figcaption>
            )}
          </figure>
        ))}
      </div>

      {/* Lightbox */}
      {lbIdx !== null && photos[lbIdx] && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex flex-col items-center justify-center p-6"
          onClick={() => setLbIdx(null)}
        >
          <img
            src={photos[lbIdx].preview_url}
            alt=""
            onClick={(e) => e.stopPropagation()}
            className="max-w-[92vw] max-h-[80vh] object-contain rounded"
          />
          <div className="mt-3 text-center text-white">
            <div className="text-sm font-medium">{photos[lbIdx].title}</div>
            <div className="text-xs text-zinc-400 mt-0.5">
              {photos[lbIdx].custom_caption || photos[lbIdx].caption}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
