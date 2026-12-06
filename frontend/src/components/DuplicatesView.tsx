import React, { useEffect, useState } from 'react';
import { Award, Check, Columns2, Copy, RefreshCw, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore } from '../store/useStudioStore';
import type { DuplicateGroup } from '../types';

export const DuplicatesView: React.FC = () => {
  const { openCompare, trackJob, refreshSummary, refreshPhotos, showToast } = useStudioStore();
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [includeResolved, setIncludeResolved] = useState(false);

  const loadGroups = async () => {
    setLoading(true);
    try {
      const res = await api.getDuplicates(includeResolved);
      setGroups(res.groups);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadGroups();
  }, [includeResolved]);

  const handleScan = async () => {
    const res = await api.triggerDuplicateScan();
    trackJob(res.job, () => void loadGroups());
    showToast('Scanning perceptual hashes & CLIP bursts...');
  };

  const handleResolve = async (groupId: string, keepPhotoId: string) => {
    await api.resolveDuplicate(groupId, keepPhotoId, true);
    showToast('Kept winner and rejected duplicates');
    await Promise.all([loadGroups(), refreshSummary(), refreshPhotos()]);
  };

  const handleAutoResolveAll = async () => {
    const res = await api.autoResolveAllDuplicates();
    showToast(`Auto-resolved ${res.resolved_groups} stacks using AI sharpness & aesthetic scores`);
    await Promise.all([loadGroups(), refreshSummary(), refreshPhotos()]);
  };

  const reasonLabel: Record<string, string> = {
    exact: 'Exact Duplicate',
    perceptual: 'Near-Duplicate',
    burst_clip: 'Burst / Visually Similar',
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <header className="h-14 px-5 border-b border-white/[0.07] bg-[#0e1014] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Copy className="w-4 h-4 text-violet-400" />
          <h1 className="text-sm font-semibold text-zinc-100">Near-Duplicates & Camera Bursts</h1>
          <span className="text-xs text-zinc-500">{groups.length} stacks</span>
        </div>

        <div className="flex items-center gap-2.5">
          <label className="text-xs text-zinc-400 flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeResolved}
              onChange={(e) => setIncludeResolved(e.target.checked)}
              className="accent-amber-500"
            />
            Show resolved
          </label>

          {groups.some((g) => !g.resolved) && (
            <button
              onClick={() => void handleAutoResolveAll()}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" /> Auto-Keep Best in All
            </button>
          )}

          <button
            onClick={() => void handleScan()}
            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Scan Library
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {!loading && groups.length === 0 && (
          <div className="max-w-md mx-auto mt-20 text-center space-y-3">
            <Copy className="w-10 h-10 text-zinc-600 mx-auto" />
            <h2 className="text-base font-medium text-zinc-200">No unresolved duplicate stacks</h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Click <strong>Scan Library</strong> to group exact copies, near-identical edits (via perceptual
              hashing), and rapid burst sequences (enhanced once Local Vision AI is indexed).
            </p>
          </div>
        )}

        {groups.map((g) => (
          <div
            key={g.id}
            className="rounded-xl bg-[#12141b] border border-white/[0.08] overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="px-2 py-0.5 rounded-md bg-violet-500/20 text-violet-300 text-[11px] font-medium">
                  {reasonLabel[g.reason] || g.reason}
                </span>
                <span className="text-xs text-zinc-400">{g.photo_count} photos</span>
                {g.resolved && (
                  <span className="text-[11px] text-emerald-400 font-medium">Resolved</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => openCompare(g.photos.slice(0, 4).map((p) => p.id))}
                  className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
                >
                  <Columns2 className="w-3.5 h-3.5" /> Synced Compare
                </button>
                {g.recommended_photo_id && !g.resolved && (
                  <button
                    onClick={() => void handleResolve(g.id, g.recommended_photo_id!)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5 stroke-[2.8]" /> Keep Recommended & Reject Rest
                  </button>
                )}
              </div>
            </div>

            <div className="p-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {g.photos.map((p) => {
                const isRec = p.id === g.recommended_photo_id;
                return (
                  <div
                    key={p.id}
                    className={`rounded-lg overflow-hidden bg-[#181b24] border flex flex-col ${
                      isRec ? 'border-amber-400/70 ring-1 ring-amber-400/30' : 'border-white/[0.07]'
                    }`}
                  >
                    <div className="relative aspect-[4/3] bg-black/40">
                      <img
                        src={p.thumb_url}
                        alt={p.title}
                        className={`w-full h-full object-cover ${
                          p.flag === 'reject' ? 'opacity-40 grayscale' : ''
                        }`}
                      />
                      {isRec && (
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-amber-400 text-zinc-950 text-[10px] font-bold flex items-center gap-0.5">
                          <Award className="w-3 h-3" /> Best
                        </span>
                      )}
                    </div>
                    <div className="p-2 flex flex-col gap-1.5">
                      <div className="text-[11px] text-zinc-200 truncate">{p.title || p.filename}</div>
                      <div className="text-[10px] font-mono text-zinc-400 flex justify-between">
                        <span>Score {p.curator_score ?? '—'}</span>
                        <span>Sharp {p.sharpness_score ?? '—'}</span>
                      </div>
                      <button
                        onClick={() => void handleResolve(g.id, p.id)}
                        className="mt-0.5 w-full py-1 rounded bg-white/[0.07] hover:bg-emerald-500 hover:text-zinc-950 text-[11px] font-medium text-zinc-200 transition cursor-pointer"
                      >
                        Keep This One
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
