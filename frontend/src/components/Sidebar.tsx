import React, { useState } from 'react';
import {
  Aperture,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  Copy,
  EyeOff,
  FolderOpen,
  Globe2,
  Images,
  Layers,
  Plus,
  ScanFace,
  Sparkles,
  Trash2,
  Users,
  Wand2,
} from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore, type SmartView } from '../store/useStudioStore';

export const Sidebar: React.FC = () => {
  const {
    mode,
    view,
    sourceId,
    albumId,
    personIds,
    year,
    activeCollectionId,
    summary,
    aiStatus,
    setNav,
    togglePerson,
    setImportModal,
    trackJob,
    refreshSummary,
    showToast,
  } = useStudioStore();

  const [yearsOpen, setYearsOpen] = useState(false);
  const [albumsOpen, setAlbumsOpen] = useState(false);
  const [creatingCol, setCreatingCol] = useState(false);
  const [newColTitle, setNewColTitle] = useState('');

  const counts = summary?.counts;

  const navItems: { id: SmartView; label: string; icon: React.ReactNode; count?: number; accent?: string }[] = [
    { id: 'all', label: 'All Photos', icon: <Images className="w-4 h-4" />, count: counts?.total },
    {
      id: 'picked',
      label: 'Picked for Showcase',
      icon: <CheckCircle2 className="w-4 h-4 text-emerald-400" />,
      count: counts?.picked,
    },
    {
      id: 'top_ai',
      label: 'Top AI Picks',
      icon: <Sparkles className="w-4 h-4 text-amber-400" />,
      count: counts?.top_ai,
    },
    {
      id: 'unreviewed',
      label: 'Unreviewed',
      icon: <Layers className="w-4 h-4 text-sky-400" />,
      count: counts?.unreviewed,
    },
    {
      id: 'blurry',
      label: 'Blurry / Soft',
      icon: <EyeOff className="w-4 h-4 text-orange-400" />,
      count: counts?.blurry,
    },
    {
      id: 'rejected',
      label: 'Rejected',
      icon: <Trash2 className="w-4 h-4 text-rose-400" />,
      count: counts?.rejected,
    },
  ];

  const handleRunAI = async () => {
    try {
      const res = await api.triggerAIIndex(false);
      trackJob(res.job);
      showToast('Started local OpenCLIP indexing on Apple Silicon');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Failed to start AI indexing');
    }
  };

  const handleScanDuplicates = async () => {
    try {
      const res = await api.triggerDuplicateScan();
      trackJob(res.job);
      showToast('Scanning for near-duplicates & bursts...');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Failed to scan duplicates');
    }
  };

  const handleScanFaces = async () => {
    try {
      const res = await api.triggerFaceScan(false);
      trackJob(res.job);
      showToast('Scanning photos for faces (RetinaFace + ArcFace)...');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Failed to scan faces');
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColTitle.trim()) return;
    const col = await api.createCollection({ title: newColTitle.trim() });
    setNewColTitle('');
    setCreatingCol(false);
    await refreshSummary();
    setNav({ mode: 'showcase', activeCollectionId: col.id });
    showToast(`Created showcase "${col.title}"`);
  };

  const pctIndexed =
    aiStatus && aiStatus.total_photos > 0
      ? Math.round((aiStatus.indexed_photos / aiStatus.total_photos) * 100)
      : 0;

  return (
    <aside className="w-64 shrink-0 bg-[#101216] border-r border-white/[0.07] flex flex-col h-full select-none">
      {/* Brand header */}
      <div className="px-4 py-3.5 border-b border-white/[0.06] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shadow-lg shadow-amber-500/20">
            <Aperture className="w-4 h-4 text-zinc-950 stroke-[2.4]" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-zinc-100 leading-none">Lumina</div>
            <div className="text-[10px] uppercase tracking-widest text-zinc-500 mt-0.5">Curation Studio</div>
          </div>
        </div>
        <button
          onClick={() => setImportModal(true)}
          className="px-2.5 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-medium flex items-center gap-1 transition cursor-pointer"
          title="Import Google Photos, Takeout, or Local Folders"
        >
          <Plus className="w-3.5 h-3.5" /> Import
        </button>
      </div>

      {/* Scrollable nav */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {/* Library Smart Views */}
        <div>
          <div className="px-2 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Library & Triage
          </div>
          <div className="space-y-0.5">
            {navItems.map((item) => {
              const active =
                mode === 'library' &&
                view === item.id &&
                !sourceId &&
                !albumId &&
                personIds.length === 0 &&
                year === null;
              return (
                <button
                  key={item.id}
                  onClick={() =>
                    setNav({
                      mode: 'library',
                      view: item.id,
                      sourceId: null,
                      albumId: null,
                      personIds: [],
                      nearLocation: null,
                      aroundTime: null,
                      year: null,
                    })
                  }
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition cursor-pointer ${
                    active
                      ? 'bg-white/[0.09] text-zinc-100 font-medium'
                      : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count !== undefined && item.count > 0 && (
                    <span className="text-[11px] tabular-nums text-zinc-500">{item.count.toLocaleString()}</span>
                  )}
                </button>
              );
            })}

            <button
              onClick={() => setNav({ mode: 'map' })}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition cursor-pointer ${
                mode === 'map'
                  ? 'bg-white/[0.09] text-zinc-100 font-medium'
                  : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Globe2 className="w-4 h-4 text-emerald-400" />
                <span className="truncate">World Map</span>
              </span>
              {(counts?.geotagged ?? 0) > 0 && (
                <span className="text-[11px] tabular-nums text-zinc-500">
                  {counts?.geotagged?.toLocaleString()}
                </span>
              )}
            </button>

            <button
              onClick={() => setNav({ mode: 'people' })}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition cursor-pointer ${
                mode === 'people'
                  ? 'bg-white/[0.09] text-zinc-100 font-medium'
                  : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Users className="w-4 h-4 text-sky-400" />
                <span className="truncate">People & Faces</span>
              </span>
              {(counts?.people ?? 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/20 text-sky-300 tabular-nums">
                  {counts?.people}
                </span>
              )}
            </button>

            <button
              onClick={() => setNav({ mode: 'duplicates' })}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition cursor-pointer ${
                mode === 'duplicates'
                  ? 'bg-white/[0.09] text-zinc-100 font-medium'
                  : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Copy className="w-4 h-4 text-violet-400" />
                <span className="truncate">Duplicates & Bursts</span>
              </span>
              {(counts?.dup_unresolved ?? 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-violet-500/20 text-violet-300 tabular-nums">
                  {counts?.dup_unresolved}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* AI Curation Engine Card */}
        <div className="mx-1 p-3 rounded-xl bg-gradient-to-b from-white/[0.04] to-white/[0.015] border border-white/[0.07]">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-semibold text-zinc-200 flex items-center gap-1.5">
              <Wand2 className="w-3.5 h-3.5 text-amber-400" /> Local Vision AI
            </span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 uppercase">
              {aiStatus?.device || 'MPS'}
            </span>
          </div>
          <div className="text-[11px] text-zinc-400 mb-2">
            {aiStatus
              ? `${aiStatus.indexed_photos.toLocaleString()} / ${aiStatus.total_photos.toLocaleString()} semantic indexed (${pctIndexed}%)`
              : 'Checking Apple Silicon GPU...'}
          </div>
          <div className="w-full h-1.5 rounded-full bg-white/[0.07] overflow-hidden mb-2.5">
            <div
              className="h-full bg-gradient-to-r from-amber-400 to-orange-500 transition-all duration-500"
              style={{ width: `${pctIndexed}%` }}
            />
          </div>
          <div className="grid grid-cols-3 gap-1">
            <button
              onClick={handleRunAI}
              disabled={!counts?.total}
              className="px-1.5 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-40 text-[10.5px] font-medium text-zinc-200 transition cursor-pointer"
            >
              {pctIndexed === 100 ? 'CLIP ✓' : 'Index AI'}
            </button>
            <button
              onClick={handleScanFaces}
              disabled={!counts?.total}
              className="px-1.5 py-1.5 rounded-md bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 text-[10.5px] font-medium text-sky-200 transition cursor-pointer flex items-center justify-center gap-0.5"
              title="Detect & recognize faces locally"
            >
              <ScanFace className="w-3 h-3" /> Faces
            </button>
            <button
              onClick={handleScanDuplicates}
              disabled={!counts?.total}
              className="px-1.5 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-40 text-[10.5px] font-medium text-zinc-200 transition cursor-pointer"
            >
              Bursts
            </button>
          </div>
        </div>

        {/* Quick People Avatars (Multi-Select Toggle) */}
        {(summary?.people || []).length > 0 && (
          <div>
            <div className="px-2 mb-1.5 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Top People
              </span>
              <div className="flex items-center gap-2">
                {personIds.length > 0 && (
                  <button
                    onClick={() => setNav({ mode: 'library', personIds: [], exactPeople: false })}
                    className="text-[10px] text-amber-300 hover:underline cursor-pointer"
                  >
                    Clear ({personIds.length})
                  </button>
                )}
                <button
                  onClick={() => setNav({ mode: 'people' })}
                  className="text-[10px] text-sky-400 hover:underline cursor-pointer"
                >
                  See all
                </button>
              </div>
            </div>
            <div className="px-1.5 grid grid-cols-4 gap-2">
              {(summary?.people || []).slice(0, 8).map((person) => {
                const active = mode === 'library' && personIds.includes(person.id);
                return (
                  <button
                    key={person.id}
                    onClick={() => togglePerson(person.id)}
                    className="flex flex-col items-center gap-1 group cursor-pointer"
                    title={
                      active
                        ? `Remove ${person.name || 'Unnamed'} from filter`
                        : personIds.length > 0
                        ? `Add ${person.name || 'Unnamed'} (photos with only selected people)`
                        : `Filter by ${person.name || 'Unnamed'} (${person.photo_count} photos)`
                    }
                  >
                    <div className="relative">
                      <div
                        className={`w-11 h-11 rounded-full overflow-hidden border-2 transition bg-zinc-900 ${
                          active
                            ? 'border-sky-400 ring-2 ring-sky-400/45 scale-105'
                            : 'border-white/10 group-hover:border-amber-400/60'
                        }`}
                      >
                        {person.cover_face_url && (
                          <img
                            src={person.cover_face_url}
                            alt={person.name || 'Person'}
                            className="w-full h-full object-cover"
                          />
                        )}
                      </div>
                      {active && (
                        <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-sky-400 text-zinc-950 flex items-center justify-center shadow ring-2 ring-[#101216]">
                          <Check className="w-2.5 h-2.5 stroke-[3.2]" />
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-[10px] truncate w-full text-center ${
                        active ? 'text-sky-300 font-medium' : 'text-zinc-400 group-hover:text-zinc-200'
                      }`}
                    >
                      {person.name || `${person.photo_count}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Showcase Collections */}
        <div>
          <div className="px-2 mb-1.5 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Showcase Galleries
            </span>
            <button
              onClick={() => setCreatingCol((v) => !v)}
              className="text-zinc-500 hover:text-amber-300 transition cursor-pointer"
              title="New Showcase Collection"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {creatingCol && (
            <form onSubmit={handleCreateCollection} className="px-1.5 mb-2">
              <input
                autoFocus
                value={newColTitle}
                onChange={(e) => setNewColTitle(e.target.value)}
                placeholder="e.g. Portfolio Highlights"
                className="w-full px-2.5 py-1.5 rounded-md bg-zinc-900 border border-amber-500/40 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setCreatingCol(false);
                }}
              />
            </form>
          )}

          <div className="space-y-0.5">
            {(summary?.collections || []).map((col) => {
              const active = mode === 'showcase' && activeCollectionId === col.id;
              return (
                <button
                  key={col.id}
                  onClick={() => setNav({ mode: 'showcase', activeCollectionId: col.id })}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition cursor-pointer ${
                    active
                      ? 'bg-amber-500/15 text-amber-200 font-medium border border-amber-500/25'
                      : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                  }`}
                >
                  <span className="truncate">{col.title}</span>
                  <span className="text-[11px] tabular-nums opacity-70">{col.photo_count}</span>
                </button>
              );
            })}
            {(summary?.collections || []).length === 0 && !creatingCol && (
              <button
                onClick={() => setCreatingCol(true)}
                className="w-full px-2.5 py-2 rounded-lg border border-dashed border-white/[0.09] text-xs text-zinc-500 hover:text-zinc-300 hover:border-white/20 transition cursor-pointer"
              >
                + Create your first Showcase
              </button>
            )}
          </div>
        </div>

        {/* Connected Sources */}
        <div>
          <div className="px-2 mb-1.5 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Sources</span>
            <button
              onClick={() => setImportModal(true)}
              className="text-zinc-500 hover:text-zinc-200 transition cursor-pointer"
              title="Connect Source"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-0.5">
            {(summary?.sources || []).map((src) => {
              const active = mode === 'library' && sourceId === src.id;
              return (
                <button
                  key={src.id}
                  onClick={() =>
                    setNav({ mode: 'library', view: 'all', sourceId: src.id, albumId: null, year: null })
                  }
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12.5px] transition cursor-pointer ${
                    active
                      ? 'bg-white/[0.09] text-zinc-100 font-medium'
                      : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    {src.type === 'google_picker' ? (
                      <CloudDownload className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    ) : (
                      <FolderOpen className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    )}
                    <span className="truncate">{src.name}</span>
                  </span>
                  <span className="text-[11px] tabular-nums text-zinc-500">
                    {src.photo_count.toLocaleString()}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Years Timeline */}
        {(summary?.years || []).length > 0 && (
          <div>
            <button
              onClick={() => setYearsOpen((o) => !o)}
              className="w-full px-2 mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300 cursor-pointer"
            >
              <span className="flex items-center gap-1">
                <Calendar className="w-3 h-3" /> Years ({summary?.years.length})
              </span>
              {yearsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
            {yearsOpen && (
              <div className="space-y-0.5 mt-1">
                {summary?.years.map((y) => {
                  const active = mode === 'library' && year === y.year;
                  return (
                    <button
                      key={y.year}
                      onClick={() =>
                        setNav({ mode: 'library', view: 'all', year: y.year, albumId: null, sourceId: null })
                      }
                      className={`w-full flex items-center justify-between px-2.5 py-1 rounded-md text-xs transition cursor-pointer ${
                        active
                          ? 'bg-white/[0.09] text-zinc-100 font-medium'
                          : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                      }`}
                    >
                      <span>{y.year}</span>
                      <span className="text-[11px] tabular-nums text-zinc-500">{y.count}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Source Albums */}
        {(summary?.albums || []).length > 0 && (
          <div>
            <button
              onClick={() => setAlbumsOpen((o) => !o)}
              className="w-full px-2 mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300 cursor-pointer"
            >
              <span>Albums ({summary?.albums.length})</span>
              {albumsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
            {albumsOpen && (
              <div className="space-y-0.5 mt-1">
                {summary?.albums.map((alb) => {
                  const active = mode === 'library' && albumId === alb.id;
                  return (
                    <button
                      key={alb.id}
                      onClick={() =>
                        setNav({ mode: 'library', view: 'all', albumId: alb.id, year: null, sourceId: null })
                      }
                      className={`w-full flex items-center justify-between px-2.5 py-1 rounded-md text-xs transition cursor-pointer ${
                        active
                          ? 'bg-white/[0.09] text-zinc-100 font-medium'
                          : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                      }`}
                    >
                      <span className="truncate">{alb.title}</span>
                      <span className="text-[11px] tabular-nums text-zinc-500">{alb.photo_count}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
