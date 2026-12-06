import React, { useEffect, useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Filter,
  GitMerge,
  RefreshCw,
  ScanFace,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore } from '../store/useStudioStore';
import type { Person } from '../types';

export const PeopleView: React.FC = () => {
  const { faceStatus, setNav, trackJob, refreshSummary, refreshFaceStatus, showToast } = useStudioStore();
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterTab, setFilterTab] = useState<'all' | 'named' | 'unnamed' | 'hidden'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');

  const loadPeople = async () => {
    setLoading(true);
    try {
      const res = await api.listPeople(filterTab === 'hidden');
      setPeople(res.people);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPeople();
  }, [filterTab]);

  const handleScanFaces = async () => {
    const res = await api.triggerFaceScan(false);
    trackJob(res.job, () => {
      void loadPeople();
      void refreshFaceStatus();
      void refreshSummary();
    });
    showToast('Started local RetinaFace + ArcFace scanning...');
  };

  const handleRecluster = async () => {
    const res = await api.reclusterFaces(0.54);
    showToast(`Re-clustered ${res.clustered_faces} faces into ${res.people_count} people`);
    await Promise.all([loadPeople(), refreshSummary(), refreshFaceStatus()]);
  };

  const commitRename = async (personId: string) => {
    const clean = nameDraft.trim();
    setEditingId(null);
    await api.updatePerson(personId, { name: clean });
    showToast(clean ? `Named person "${clean}"` : 'Cleared person name');
    await Promise.all([loadPeople(), refreshSummary(), refreshFaceStatus()]);
  };

  const toggleHide = async (p: Person) => {
    await api.updatePerson(p.id, { hidden: !p.hidden });
    showToast(p.hidden ? 'Restored person cluster' : 'Hidden cluster');
    await Promise.all([loadPeople(), refreshSummary(), refreshFaceStatus()]);
  };

  const handleMergeSelected = async () => {
    if (selectedIds.length < 2) return;
    // Prefer merging into the first named person among selection, else the largest cluster
    const selectedPeople = people.filter((p) => selectedIds.includes(p.id));
    selectedPeople.sort((a, b) => {
      const aNamed = a.name.trim() ? 1 : 0;
      const bNamed = b.name.trim() ? 1 : 0;
      if (aNamed !== bNamed) return bNamed - aNamed;
      return b.photo_count - a.photo_count;
    });
    const target = selectedPeople[0];
    const sources = selectedPeople.slice(1).map((p) => p.id);
    const merged = await api.mergePeople(target.id, sources);
    setSelectedIds([]);
    showToast(`Merged ${selectedPeople.length} clusters into "${merged.name || 'Unnamed Person'}" (${merged.photo_count} photos)`);
    await Promise.all([loadPeople(), refreshSummary(), refreshFaceStatus()]);
  };

  const handleFilterTogether = () => {
    if (!selectedIds.length) return;
    setNav({
      mode: 'library',
      view: 'all',
      personIds: selectedIds,
      sourceId: null,
      albumId: null,
      year: null,
    });
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const filtered = people.filter((p) => {
    if (filterTab === 'hidden') return Boolean(p.hidden);
    if (p.hidden) return false;
    if (filterTab === 'named') return Boolean(p.name.trim());
    if (filterTab === 'unnamed') return !p.name.trim();
    return true;
  });

  const pctScanned =
    faceStatus && faceStatus.total_photos > 0
      ? Math.round((faceStatus.face_indexed / faceStatus.total_photos) * 100)
      : 0;

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Header */}
      <header className="min-h-14 px-5 py-2.5 border-b border-white/[0.07] bg-[#0e1014] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Users className="w-4 h-4 text-sky-400 shrink-0" />
          <h1 className="text-sm font-semibold text-zinc-100 whitespace-nowrap">People & Face Recognition</h1>
          {faceStatus && (
            <span className="text-xs text-zinc-500 tabular-nums whitespace-nowrap">
              {faceStatus.total_people} people · {faceStatus.total_faces.toLocaleString()} faces ({pctScanned}%)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Filter Tabs */}
          <div className="flex items-center gap-0.5 bg-white/[0.04] p-0.5 rounded-lg border border-white/[0.07]">
            {(['all', 'named', 'unnamed', 'hidden'] as const).map((t) => (
              <button
                key={t}
                onClick={() => {
                  setFilterTab(t);
                  setSelectedIds([]);
                }}
                className={`px-2.5 py-1 rounded-md text-xs capitalize transition cursor-pointer ${
                  filterTab === t
                    ? 'bg-white/12 text-zinc-100 font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <button
            onClick={() => void handleRecluster()}
            className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
            title="Re-run identity clustering (preserves all named people)"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Re-Cluster
          </button>

          <button
            onClick={() => void handleScanFaces()}
            className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <ScanFace className="w-3.5 h-3.5" /> {pctScanned === 100 ? 'Scan New Photos' : 'Scan Faces'}
          </button>
        </div>
      </header>

      {/* Multi-select action bar */}
      {selectedIds.length > 0 && (
        <div className="px-5 py-2.5 bg-sky-500/10 border-b border-sky-500/25 flex items-center justify-between">
          <span className="text-xs font-medium text-sky-200">
            {selectedIds.length} {selectedIds.length === 1 ? 'person' : 'people'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={handleFilterTogether}
              className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-zinc-100 font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Filter className="w-3.5 h-3.5" />
              {selectedIds.length > 1 ? 'Show Photos Together' : 'View Photos'}
            </button>
            {selectedIds.length >= 2 && (
              <button
                onClick={() => void handleMergeSelected()}
                className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <GitMerge className="w-3.5 h-3.5" /> Merge Into One Person
              </button>
            )}
            <button
              onClick={() => setSelectedIds([])}
              className="px-2 py-1 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* People Avatar Grid */}
      <div className="flex-1 overflow-y-auto p-6">
        {!loading && filtered.length === 0 ? (
          <div className="max-w-md mx-auto mt-20 text-center space-y-3">
            <ScanFace className="w-11 h-11 text-sky-400/70 mx-auto" />
            <h2 className="text-base font-medium text-zinc-200">
              {faceStatus?.total_faces ? 'No people in this filter tab' : 'No faces scanned yet'}
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Click <strong>Scan Faces</strong> to run 100% local RetinaFace + ArcFace detection and automatic
              identity clustering across your library—nothing is ever uploaded to the cloud.
            </p>
            {!faceStatus?.total_faces && (
              <button
                onClick={() => void handleScanFaces()}
                className="mt-2 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 text-xs font-semibold cursor-pointer"
              >
                Start Local Face Scan
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
            {filtered.map((p) => {
              const selected = selectedIds.includes(p.id);
              const isEditing = editingId === p.id;
              return (
                <div
                  key={p.id}
                  className={`group relative rounded-2xl bg-[#13161e] border p-3 flex flex-col items-center transition ${
                    selected
                      ? 'border-sky-400 ring-2 ring-sky-400/35'
                      : 'border-white/[0.07] hover:border-white/20'
                  }`}
                >
                  {/* Selection checkbox */}
                  <button
                    onClick={() => toggleSelect(p.id)}
                    className={`absolute top-2.5 left-2.5 w-5 h-5 rounded-md border flex items-center justify-center transition cursor-pointer ${
                      selected
                        ? 'bg-sky-400 border-sky-400 text-zinc-950 opacity-100'
                        : 'bg-black/50 border-white/25 text-transparent opacity-0 group-hover:opacity-100'
                    }`}
                    title="Select to Merge or Filter Together"
                  >
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </button>

                  {/* Hide button */}
                  <button
                    onClick={() => void toggleHide(p)}
                    className="absolute top-2.5 right-2.5 p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/10 opacity-0 group-hover:opacity-100 transition cursor-pointer"
                    title={p.hidden ? 'Unhide' : 'Hide cluster'}
                  >
                    {p.hidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>

                  {/* Avatar */}
                  <button
                    onClick={() =>
                      setNav({
                        mode: 'library',
                        view: 'all',
                        personIds: [p.id],
                        sourceId: null,
                        albumId: null,
                        year: null,
                      })
                    }
                    className="w-28 h-28 rounded-full overflow-hidden border-2 border-white/10 group-hover:border-amber-400/60 transition shadow-xl mt-1 cursor-pointer bg-zinc-900"
                  >
                    {p.cover_face_url ? (
                      <img
                        src={p.cover_face_url}
                        alt={p.name || 'Unnamed Person'}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600">
                        <Users className="w-8 h-8" />
                      </div>
                    )}
                  </button>

                  {/* Inline Name Editor */}
                  <div className="mt-3 w-full text-center">
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void commitRename(p.id);
                        }}
                      >
                        <input
                          autoFocus
                          value={nameDraft}
                          onChange={(e) => setNameDraft(e.target.value)}
                          onBlur={() => void commitRename(p.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          placeholder="Enter name..."
                          className="w-full px-2 py-1 text-center rounded-md bg-zinc-900 border border-amber-400/60 text-xs text-zinc-100 focus:outline-none"
                        />
                      </form>
                    ) : (
                      <button
                        onClick={() => {
                          setEditingId(p.id);
                          setNameDraft(p.name || '');
                        }}
                        className={`text-xs font-medium truncate max-w-full px-2 py-0.5 rounded hover:bg-white/[0.08] transition cursor-pointer ${
                          p.name ? 'text-zinc-100' : 'text-amber-300/80 italic'
                        }`}
                        title="Click to name or rename"
                      >
                        {p.name || '+ Add Name'}
                      </button>
                    )}
                    <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                      {p.photo_count} {p.photo_count === 1 ? 'photo' : 'photos'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
