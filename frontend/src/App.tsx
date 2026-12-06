import React, { useEffect } from 'react';
import { CompareView } from './components/CompareView';
import { DuplicatesView } from './components/DuplicatesView';
import { FilterBar } from './components/FilterBar';
import { ImportModal } from './components/ImportModal';
import { JobProgressToast } from './components/JobProgressToast';
import { LoupeView } from './components/LoupeView';
import { MapView } from './components/MapView';
import { PeopleView } from './components/PeopleView';
import { PhotoGrid } from './components/PhotoGrid';
import { ShortcutsModal } from './components/ShortcutsModal';
import { ShowcaseStudio } from './components/ShowcaseStudio';
import { Sidebar } from './components/Sidebar';
import { SlideshowView } from './components/SlideshowView';
import { useStudioStore } from './store/useStudioStore';

export function App() {
  const {
    mode,
    refreshSummary,
    refreshPhotos,
    refreshAIStatus,
    refreshFaceStatus,
    loupePhotoId,
    compareIds,
    slideshowPhotos,
    selectedIds,
    batchUpdateSelected,
    setShortcutsModal,
    setImportModal,
    showToast,
  } = useStudioStore();

  useEffect(() => {
    void refreshSummary();
    void refreshAIStatus();
    void refreshFaceStatus();
    void refreshPhotos();

    // Detect OAuth redirect return from Google Photos Picker setup
    const params = new URLSearchParams(window.location.search);
    if (params.get('google_connected') === '1') {
      showToast('Google Photos Picker API connected!');
      setImportModal(true);
      window.history.replaceState({}, '', '/');
    } else if (params.get('google_error')) {
      showToast(`Google auth error: ${params.get('google_error')}`);
      window.history.replaceState({}, '', '/');
    }
  }, []);

  // Global grid shortcuts (when Loupe & Compare are closed)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsModal(true);
        return;
      }
      if (loupePhotoId || compareIds.length > 0 || slideshowPhotos.length > 0 || selectedIds.length === 0) return;

      if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        void batchUpdateSelected({ flag: 'pick' });
      } else if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        void batchUpdateSelected({ flag: 'reject' });
      } else if (e.key >= '1' && e.key <= '5') {
        e.preventDefault();
        void batchUpdateSelected({ rating: Number(e.key) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [loupePhotoId, compareIds.length, slideshowPhotos.length, selectedIds.length, batchUpdateSelected, setShortcutsModal]);

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-[#0b0c0f] text-zinc-100">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {mode === 'library' && (
          <>
            <FilterBar />
            <PhotoGrid />
          </>
        )}
        {mode === 'map' && <MapView />}
        {mode === 'people' && <PeopleView />}
        {mode === 'duplicates' && <DuplicatesView />}
        {mode === 'showcase' && <ShowcaseStudio />}
      </main>

      <LoupeView />
      <CompareView />
      <SlideshowView />
      <ImportModal />
      <ShortcutsModal />
      <JobProgressToast />
    </div>
  );
}

export default App;
