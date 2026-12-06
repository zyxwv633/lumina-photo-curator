import React, { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  CalendarClock,
  Gauge,
  HelpCircle,
  MapPin,
  Play,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';

export const FilterBar: React.FC = () => {
  const {
    query,
    setQuery,
    refreshPhotos,
    minRating,
    setMinRating,
    sort,
    setSort,
    totalPhotos,
    usedSemantic,
    showScoreBadges,
    toggleScoreBadges,
    thumbSize,
    setThumbSize,
    aiStatus,
    personIds,
    exactPeople,
    setExactPeople,
    nearLocation,
    setNearbyRadius,
    aroundTime,
    setAroundWindowHours,
    summary,
    photos,
    selectedIds,
    openSlideshow,
    setNav,
    setShortcutsModal,
  } = useStudioStore();

  const [localQ, setLocalQ] = useState(query);

  useEffect(() => {
    setLocalQ(query);
  }, [query]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (localQ !== query) {
        setQuery(localQ);
        void refreshPhotos();
      }
    }, 260);
    return () => window.clearTimeout(t);
  }, [localQ, query, setQuery, refreshPhotos]);

  const semanticReady = (aiStatus?.indexed_photos ?? 0) > 0;

  return (
    <header className="h-14 shrink-0 px-4 border-b border-white/[0.07] bg-[#0e1014]/95 backdrop-blur flex items-center gap-3">
      {/* Search Box */}
      <div className="relative flex-1 max-w-xl">
        <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          value={localQ}
          onChange={(e) => setLocalQ(e.target.value)}
          placeholder={
            semanticReady
              ? 'Semantic AI search ("golden hour mountain", "smiling dog") or filename...'
              : 'Search title, tags, camera, filename (run AI Index for semantic search)...'
          }
          className="w-full pl-9 pr-24 py-1.5 rounded-lg bg-white/[0.05] border border-white/[0.09] focus:border-amber-500/50 focus:bg-white/[0.07] text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none transition"
        />
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
          {usedSemantic && localQ.trim() && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold flex items-center gap-1">
              <Sparkles className="w-2.5 h-2.5" /> CLIP
            </span>
          )}
          {localQ && (
            <button
              onClick={() => {
                setLocalQ('');
                setQuery('');
                void refreshPhotos();
              }}
              className="p-0.5 text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Active Person Filter Chips */}
      {personIds.length > 0 && (
        <div className="flex items-center gap-1.5 shrink-0">
          {personIds.map((pid) => {
            const p = summary?.people?.find((x) => x.id === pid);
            return (
              <span
                key={pid}
                className="pl-1 pr-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-500/35 text-xs text-sky-200 flex items-center gap-1.5"
              >
                {p?.cover_face_url && (
                  <img src={p.cover_face_url} alt="" className="w-4 h-4 rounded-full object-cover" />
                )}
                <span>{p?.name || 'Person'}</span>
                <button
                  onClick={() => setNav({ personIds: personIds.filter((x) => x !== pid) })}
                  className="text-sky-300 hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            );
          })}
          <button
            onClick={() => setExactPeople(!exactPeople)}
            className={`px-2 py-0.5 rounded-full text-[11px] font-medium border transition cursor-pointer ${
              exactPeople
                ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                : 'bg-white/[0.05] border-white/10 text-zinc-400 hover:text-zinc-200'
            }`}
            title={
              exactPeople
                ? 'Showing photos with ONLY these people (no other faces). Click to allow others.'
                : 'Allowing other people in the photo too. Click to require ONLY these people.'
            }
          >
            {exactPeople ? (personIds.length === 1 ? 'Solo only' : 'Only them') : '+ Others'}
          </button>
        </div>
      )}

      {/* Active Nearby Geolocation Chip with Radius Picker */}
      {nearLocation && (
        <div className="pl-2 pr-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-200 flex items-center gap-1.5 shrink-0 max-w-[280px]">
          <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">{nearLocation.label}</span>
          <select
            value={nearLocation.radiusKm}
            onChange={(e) => setNearbyRadius(Number(e.target.value))}
            className="bg-black/40 border border-emerald-500/30 rounded px-1 py-0.5 text-[11px] font-mono text-emerald-200 focus:outline-none cursor-pointer"
            title="Search radius"
          >
            <option value={0.5} className="bg-zinc-900">500m</option>
            <option value={1} className="bg-zinc-900">1km</option>
            <option value={5} className="bg-zinc-900">5km</option>
            <option value={25} className="bg-zinc-900">25km</option>
            <option value={100} className="bg-zinc-900">100km</option>
          </select>
          <button
            onClick={() => setNav({ nearLocation: null })}
            className="text-emerald-300 hover:text-white cursor-pointer"
            title="Clear nearby filter"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Active Around-Time Filter Chip with Window Selector */}
      {aroundTime && (
        <div className="pl-2 pr-1.5 py-0.5 rounded-full bg-violet-500/18 border border-violet-400/40 text-xs text-violet-200 flex items-center gap-1.5 shrink-0">
          <CalendarClock className="w-3.5 h-3.5 text-violet-300 shrink-0" />
          <span className="font-mono text-[11px]">{aroundTime.takenAt.slice(0, 10)}</span>
          <select
            value={aroundTime.windowHours}
            onChange={(e) => setAroundWindowHours(Number(e.target.value))}
            className="bg-black/40 border border-violet-400/30 rounded px-1 py-0.5 text-[11px] font-mono text-violet-200 focus:outline-none cursor-pointer"
            title="Time window before and after"
          >
            <option value={6} className="bg-zinc-900">±6 hrs</option>
            <option value={24} className="bg-zinc-900">±1 day</option>
            <option value={48} className="bg-zinc-900">±2 days</option>
            <option value={168} className="bg-zinc-900">±1 week</option>
            <option value={720} className="bg-zinc-900">±1 month</option>
          </select>
          <button
            onClick={() => setNav({ aroundTime: null })}
            className="text-violet-300 hover:text-white cursor-pointer"
            title="Clear date window filter"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Min Rating Pills */}
      <div className="hidden md:flex items-center gap-1 bg-white/[0.04] p-0.5 rounded-lg border border-white/[0.07]">
        {[0, 3, 4, 5].map((r) => (
          <button
            key={r}
            onClick={() => setMinRating(r)}
            className={`px-2 py-1 rounded-md text-xs flex items-center gap-0.5 transition cursor-pointer ${
              minRating === r
                ? 'bg-amber-500/20 text-amber-300 font-medium'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {r === 0 ? (
              'All ★'
            ) : (
              <>
                {r}
                <Star className="w-3 h-3 fill-current" />+
              </>
            )}
          </button>
        ))}
      </div>

      {/* Sort Selector */}
      <div className="flex items-center gap-1.5 bg-white/[0.04] px-2.5 py-1 rounded-lg border border-white/[0.07]">
        <ArrowUpDown className="w-3.5 h-3.5 text-zinc-500" />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="bg-transparent text-xs text-zinc-200 focus:outline-none cursor-pointer"
        >
          {nearLocation && (
            <option value="distance_asc" className="bg-zinc-900">Closest First</option>
          )}
          <option value="date_desc" className="bg-zinc-900">Newest First</option>
          <option value="date_asc" className="bg-zinc-900">Oldest First</option>
          <option value="curator_desc" className="bg-zinc-900">Best AI Curator Score</option>
          <option value="aesthetic_desc" className="bg-zinc-900">Highest Aesthetic</option>
          <option value="sharpness_desc" className="bg-zinc-900">Sharpest Focus</option>
          <option value="rating_desc" className="bg-zinc-900">Highest Rated</option>
        </select>
      </div>

      {/* Score Badges Toggle */}
      <button
        onClick={toggleScoreBadges}
        title="Toggle AI Score Badges"
        className={`p-1.5 rounded-lg border transition cursor-pointer ${
          showScoreBadges
            ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
            : 'bg-white/[0.04] border-white/[0.07] text-zinc-500 hover:text-zinc-300'
        }`}
      >
        <Gauge className="w-4 h-4" />
      </button>

      {/* Grid Size Slider */}
      <input
        type="range"
        min={150}
        max={340}
        step={10}
        value={thumbSize}
        onChange={(e) => setThumbSize(Number(e.target.value))}
        className="hidden xl:block w-20 accent-amber-500 cursor-pointer"
        title="Thumbnail Size"
      />

      {/* Result count, Slideshow & Shortcuts */}
      <button
        disabled={photos.length === 0}
        onClick={() => {
          const list =
            selectedIds.length > 0 ? photos.filter((p) => selectedIds.includes(p.id)) : photos;
          openSlideshow(list, 0);
        }}
        className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 border border-amber-500/35 text-amber-300 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0"
        title={
          selectedIds.length > 0
            ? `Play slideshow of ${selectedIds.length} selected photos`
            : 'Play full-screen slideshow of current view'
        }
      >
        <Play className="w-3.5 h-3.5 fill-current" />
        <span className="hidden sm:inline">
          {selectedIds.length > 0 ? `Slideshow (${selectedIds.length})` : 'Slideshow'}
        </span>
      </button>

      <span className="text-xs text-zinc-500 tabular-nums whitespace-nowrap">
        {totalPhotos.toLocaleString()} photos
      </span>
      <button
        onClick={() => setShortcutsModal(true)}
        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
        title="Keyboard Shortcuts (?)"
      >
        <HelpCircle className="w-4 h-4" />
      </button>
    </header>
  );
};
