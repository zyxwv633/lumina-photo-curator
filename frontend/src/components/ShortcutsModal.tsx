import React from 'react';
import { Keyboard, X } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';

const SHORTCUTS = [
  ['P', 'Pick photo for Showcase'],
  ['X', 'Reject photo'],
  ['U', 'Clear Pick / Reject flag'],
  ['1 – 5', 'Set star rating (0 clears rating)'],
  ['← / →  or  K / J', 'Previous / Next photo in Loupe'],
  ['Shift + A', 'Toggle Auto-Advance after rating/flagging'],
  ['C', 'Open Side-by-Side Synced Compare'],
  ['Z', 'Toggle 100% Zoom in Loupe'],
  ['R / Shift+R', 'Rotate Photo 90° Right / Left'],
  ['F', 'Toggle Face Boxes (Loupe) / Fullscreen (Slideshow)'],
  ['Space', 'Pause / Resume Slideshow'],
  ['S', 'Toggle Shuffle in Slideshow'],
  ['I', 'Toggle EXIF & AI Quality Inspector'],
  ['G / Esc', 'Return to Library Grid'],
  ['Shift + Click', 'Range-select photos in Grid'],
  ['?', 'Show this shortcut cheat sheet'],
];

export const ShortcutsModal: React.FC = () => {
  const { showShortcutsModal, setShortcutsModal } = useStudioStore();
  if (!showShortcutsModal) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setShortcutsModal(false)}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#13161e] border border-white/12 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <span className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-amber-400" /> Keyboard Triage Shortcuts
          </span>
          <button
            onClick={() => setShortcutsModal(false)}
            className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 divide-y divide-white/[0.06]">
          {SHORTCUTS.map(([keys, desc]) => (
            <div key={keys} className="py-2 flex items-center justify-between text-xs">
              <span className="text-zinc-300">{desc}</span>
              <kbd className="px-2 py-0.5 rounded bg-white/[0.08] border border-white/10 font-mono text-[11px] text-amber-300">
                {keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
