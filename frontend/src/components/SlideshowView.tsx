import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  Pause,
  Play,
  Shuffle,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import type { Photo } from '../types';

const INTERVAL_OPTIONS = [3, 5, 8, 12];

export const SlideshowView: React.FC = () => {
  const { slideshowPhotos, slideshowStartIndex, closeSlideshow, updatePhotoOptimistic } = useStudioStore();

  const [playing, setPlaying] = useState(true);
  const [intervalSec, setIntervalSec] = useState(5);
  const [shuffle, setShuffle] = useState(false);
  const [kenBurns, setKenBurns] = useState(true);
  const [showCaptions, setShowCaptions] = useState(true);
  const [hudVisible, setHudVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [slideTick, setSlideTick] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);

  // Build playback order (original or Fisher-Yates shuffled)
  const order = useMemo(() => {
    const idxs = slideshowPhotos.map((_, i) => i);
    if (!shuffle) return idxs;
    const copy = [...idxs];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }, [slideshowPhotos.length, shuffle]);

  const [cursor, setCursor] = useState(0);

  // Reset when a new slideshow opens
  useEffect(() => {
    if (!slideshowPhotos.length) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setCursor(Math.min(slideshowStartIndex, slideshowPhotos.length - 1));
    setPlaying(true);
    setHudVisible(true);
    setSlideTick((t) => t + 1);
  }, [slideshowPhotos.length, slideshowStartIndex]);

  const photo: Photo | null =
    slideshowPhotos.length > 0 && order.length > 0
      ? slideshowPhotos[order[cursor % order.length]] ?? null
      : null;

  const goNext = useCallback(() => {
    if (!order.length) return;
    setCursor((c) => (c + 1) % order.length);
    setSlideTick((t) => t + 1);
  }, [order.length]);

  const goPrev = useCallback(() => {
    if (!order.length) return;
    setCursor((c) => (c - 1 + order.length) % order.length);
    setSlideTick((t) => t + 1);
  }, [order.length]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      rootRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Preload next 2 preview images for zero-flicker transitions
  useEffect(() => {
    if (!slideshowPhotos.length || !order.length) return;
    for (const offset of [1, 2]) {
      const nextP = slideshowPhotos[order[(cursor + offset) % order.length]];
      if (nextP && nextP.media_type === 'photo') {
        const img = new Image();
        img.src = nextP.preview_url;
      }
    }
  }, [cursor, order, slideshowPhotos]);

  // Auto-advance timer (videos advance via onEnded instead)
  useEffect(() => {
    if (!photo || !playing || photo.media_type === 'video') return;
    const id = window.setTimeout(goNext, intervalSec * 1000);
    return () => window.clearTimeout(id);
  }, [photo, playing, intervalSec, slideTick, goNext]);

  // Auto-hide HUD after 2.6s of pointer stillness
  const wakeHud = useCallback(() => {
    setHudVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setHudVisible(false), 2600);
  }, []);

  useEffect(() => {
    if (!slideshowPhotos.length) return;
    wakeHud();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [slideshowPhotos.length, wakeHud]);

  // Keyboard shortcuts during slideshow
  useEffect(() => {
    if (!photo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }
        closeSlideshow();
      } else if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
        wakeHud();
      } else if (e.key === 'ArrowRight' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        setShuffle((s) => !s);
        wakeHud();
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        void updatePhotoOptimistic(photo.id, { flag: photo.flag === 'pick' ? 'none' : 'pick' });
        wakeHud();
      } else if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        void updatePhotoOptimistic(photo.id, { flag: photo.flag === 'reject' ? 'none' : 'reject' });
        wakeHud();
      } else if (e.key >= '0' && e.key <= '5') {
        e.preventDefault();
        void updatePhotoOptimistic(photo.id, { rating: Number(e.key) });
        wakeHud();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photo, closeSlideshow, goNext, goPrev, toggleFullscreen, updatePhotoOptimistic, wakeHud]);

  if (!photo) return null;

  const fx = Math.round((photo.focal_x ?? 0.5) * 100);
  const fy = Math.round((photo.focal_y ?? 0.5) * 100);
  const displayCaption = photo.custom_caption || photo.caption || '';
  const dateLabel = photo.taken_at ? photo.taken_at.slice(0, 10) : '';

  return (
    <div
      ref={rootRef}
      onMouseMove={wakeHud}
      className="fixed inset-0 z-[60] bg-black flex items-center justify-center overflow-hidden select-none"
    >
      {/* Subtle ambient blurred backdrop */}
      {photo.media_type === 'photo' && (
        <div
          key={`bg-${photo.id}`}
          className="absolute inset-0 bg-cover bg-center scale-110 blur-3xl opacity-25 transition-opacity duration-700 pointer-events-none"
          style={{ backgroundImage: `url(${photo.thumb_url})` }}
        />
      )}

      {/* Active Slide Stage */}
      <div
        className="relative w-full h-full flex items-center justify-center p-4 sm:p-8"
        onClick={() => {
          setPlaying((p) => !p);
          wakeHud();
        }}
      >
        {photo.media_type === 'video' ? (
          <video
            key={photo.id}
            src={photo.original_url}
            autoPlay
            playsInline
            controls={hudVisible}
            onEnded={goNext}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full rounded shadow-2xl"
          />
        ) : (
          <img
            key={`${photo.id}-${slideTick}`}
            src={photo.preview_url}
            alt={photo.title}
            style={
              {
                transformOrigin: `${fx}% ${fy}%`,
                '--kb-dur': `${intervalSec + 1.2}s`,
              } as React.CSSProperties
            }
            className={`max-w-full max-h-full object-contain rounded shadow-[0_24px_90px_rgba(0,0,0,0.85)] lumina-slide-fade ${
              kenBurns && playing ? 'lumina-ken-burns' : ''
            }`}
          />
        )}
      </div>

      {/* Left / Right Navigation Arrows */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          goPrev();
        }}
        className={`fixed left-5 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white flex items-center justify-center transition-opacity duration-300 cursor-pointer ${
          hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        title="Previous (←)"
      >
        <ChevronLeft className="w-6 h-6" />
      </button>
      <button
        onClick={(e) => {
          e.stopPropagation();
          goNext();
        }}
        className={`fixed right-5 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white flex items-center justify-center transition-opacity duration-300 cursor-pointer ${
          hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        title="Next (→)"
      >
        <ChevronRight className="w-6 h-6" />
      </button>

      {/* Top Auto-Hiding Control Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`fixed top-0 inset-x-0 px-5 py-4 bg-gradient-to-b from-black/85 via-black/45 to-transparent flex flex-wrap items-center justify-between gap-3 transition-opacity duration-300 ${
          hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="px-2.5 py-1 rounded-full bg-white/10 backdrop-blur text-xs font-mono text-zinc-200 tabular-nums">
            {cursor + 1} / {order.length.toLocaleString()}
          </span>
          {!playing && (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-[11px] font-semibold text-amber-300">
              Paused
            </span>
          )}
          {photo.curator_score !== null && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 text-[11px] text-amber-300 font-mono">
              <Sparkles className="w-3 h-3" /> {Math.round(photo.curator_score)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Speed selector */}
          <div className="flex items-center gap-0.5 bg-white/10 backdrop-blur p-0.5 rounded-lg">
            {INTERVAL_OPTIONS.map((sec) => (
              <button
                key={sec}
                onClick={() => setIntervalSec(sec)}
                className={`px-2 py-1 rounded-md text-xs font-mono transition cursor-pointer ${
                  intervalSec === sec ? 'bg-amber-400 text-zinc-950 font-bold' : 'text-zinc-300 hover:text-white'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>

          <button
            onClick={() => setKenBurns((k) => !k)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
              kenBurns
                ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                : 'bg-white/10 border-white/10 text-zinc-300 hover:text-white'
            }`}
            title="Toggle slow Ken Burns pan & zoom"
          >
            Motion
          </button>

          <button
            onClick={() => {
              setShuffle((s) => !s);
              setCursor(0);
            }}
            className={`p-1.5 rounded-lg border transition cursor-pointer ${
              shuffle
                ? 'bg-sky-500/25 border-sky-400/40 text-sky-200'
                : 'bg-white/10 border-white/10 text-zinc-300 hover:text-white'
            }`}
            title="Shuffle order (S)"
          >
            <Shuffle className="w-4 h-4" />
          </button>

          <button
            onClick={() => setShowCaptions((c) => !c)}
            className={`p-1.5 rounded-lg border transition cursor-pointer ${
              showCaptions
                ? 'bg-white/20 border-white/20 text-white'
                : 'bg-white/10 border-white/10 text-zinc-400 hover:text-white'
            }`}
            title="Toggle photo captions"
          >
            <Captions className="w-4 h-4" />
          </button>

          <button
            onClick={toggleFullscreen}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 text-zinc-200 cursor-pointer"
            title="Toggle Fullscreen (F)"
          >
            {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </button>

          <button
            onClick={() => {
              if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
              closeSlideshow();
            }}
            className="ml-1 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            title="Exit Slideshow (Esc)"
          >
            <X className="w-3.5 h-3.5" /> Exit
          </button>
        </div>
      </div>

      {/* Bottom Caption & Live Triage Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`fixed bottom-0 inset-x-0 px-6 pb-5 pt-10 bg-gradient-to-t from-black/90 via-black/50 to-transparent transition-opacity duration-300 ${
          hudVisible || showCaptions ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-5xl mx-auto flex flex-wrap items-end justify-between gap-4">
          {showCaptions ? (
            <div className="min-w-0 max-w-xl">
              <div className="text-base font-medium text-white truncate drop-shadow">
                {photo.title || photo.filename}
              </div>
              {displayCaption && (
                <div className="text-xs text-zinc-300 mt-0.5 line-clamp-2">{displayCaption}</div>
              )}
              <div className="text-[11px] font-mono text-zinc-400 mt-1 flex items-center gap-2">
                {dateLabel && <span>{dateLabel}</span>}
                {photo.camera_model && <span>· {photo.camera_model}</span>}
                {photo.album_titles.length > 0 && <span>· {photo.album_titles[0]}</span>}
              </div>
            </div>
          ) : (
            <div />
          )}

          {/* Playback + Live Triage Controls (shown when HUD is active) */}
          <div
            className={`flex items-center gap-2 transition-opacity duration-300 ${
              hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <button
              onClick={() => setPlaying((p) => !p)}
              className="px-3.5 py-1.5 rounded-full bg-white text-zinc-950 hover:bg-amber-400 text-xs font-semibold flex items-center gap-1.5 shadow-lg transition cursor-pointer"
              title="Play / Pause (Space)"
            >
              {playing ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              {playing ? 'Pause' : 'Play'}
            </button>

            <button
              onClick={() =>
                void updatePhotoOptimistic(photo.id, { flag: photo.flag === 'pick' ? 'none' : 'pick' })
              }
              className={`px-2.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 border transition cursor-pointer ${
                photo.flag === 'pick'
                  ? 'bg-emerald-500 border-emerald-400 text-zinc-950'
                  : 'bg-black/60 border-white/15 text-zinc-200 hover:border-emerald-400/60'
              }`}
              title="Pick for Showcase (P)"
            >
              <Check className="w-3.5 h-3.5 stroke-[2.8]" /> Pick
            </button>

            <button
              onClick={() =>
                void updatePhotoOptimistic(photo.id, { flag: photo.flag === 'reject' ? 'none' : 'reject' })
              }
              className={`px-2.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 border transition cursor-pointer ${
                photo.flag === 'reject'
                  ? 'bg-rose-500 border-rose-400 text-white'
                  : 'bg-black/60 border-white/15 text-zinc-200 hover:border-rose-400/60'
              }`}
              title="Reject (X)"
            >
              <X className="w-3.5 h-3.5 stroke-[2.8]" /> Reject
            </button>

            <div className="hidden sm:flex items-center gap-0.5 px-2 py-1 rounded-full bg-black/60 border border-white/15">
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  onClick={() => void updatePhotoOptimistic(photo.id, { rating: photo.rating === s ? 0 : s })}
                  className="p-0.5 cursor-pointer"
                  title={`Rate ${s} stars`}
                >
                  <Star
                    className={`w-3.5 h-3.5 ${
                      s <= photo.rating ? 'text-amber-400 fill-amber-400' : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Thin Animated Slide Progress Bar */}
        {playing && photo.media_type === 'photo' && (
          <div className="fixed bottom-0 inset-x-0 h-0.5 bg-white/10">
            <div
              key={`bar-${slideTick}-${intervalSec}`}
              className="h-full bg-amber-400 lumina-slide-progress"
              style={{ animationDuration: `${intervalSec}s` }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
