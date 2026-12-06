import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  CloudDownload,
  ExternalLink,
  FolderOpen,
  KeyRound,
  Loader2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore } from '../store/useStudioStore';
import type { GoogleStatus } from '../types';

export const ImportModal: React.FC = () => {
  const { showImportModal, setImportModal, trackJob, showToast } = useStudioStore();
  const [tab, setTab] = useState<'takeout' | 'picker' | 'local'>('takeout');

  // Takeout & Local state
  const [takeoutPath, setTakeoutPath] = useState('');
  const [takeoutName, setTakeoutName] = useState('Google Photos Takeout');
  const [localPath, setLocalPath] = useState('');
  const [localName, setLocalName] = useState('');
  const [flickrInfo, setFlickrInfo] = useState<{
    available: boolean;
    path: string;
    already_connected: boolean;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Google Picker API state
  const [googleStatus, setGoogleStatus] = useState<GoogleStatus | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [pickerSession, setPickerSession] = useState<{ id: string; uri: string } | null>(null);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    if (!showImportModal) return;
    setError(null);
    api
      .getSources()
      .then((res) => setFlickrInfo(res.detected_flickr_archive))
      .catch(() => {});
    api
      .getGoogleStatus()
      .then((st) => setGoogleStatus(st))
      .catch(() => {});
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [showImportModal]);

  if (!showImportModal) return null;

  const submitSource = async (type: 'takeout' | 'flickr_archive' | 'local_folder', path: string, name?: string) => {
    if (!path.trim()) {
      setError('Please enter a valid folder or .zip path.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.createSource({ type, path: path.trim(), name: name?.trim() || undefined });
      trackJob(res.job);
      showToast(`Started importing ${res.name}`);
      setImportModal(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to start import');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveGoogleCreds = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const st = await api.setGoogleCredentials(clientId, clientSecret);
      setGoogleStatus(st);
      setClientId('');
      setClientSecret('');
      showToast('Saved Google OAuth credentials locally');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save credentials');
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    try {
      const { auth_url } = await api.getGoogleAuthUrl();
      window.location.href = auth_url;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to start Google sign-in');
    }
  };

  const handleLaunchPicker = async () => {
    setError(null);
    try {
      const session = await api.createPickerSession(2000);
      const uri = session.pickerUriAutoclose || session.pickerUri;
      setPickerSession({ id: session.id, uri });
      window.open(uri, '_blank', 'noopener,noreferrer');

      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(async () => {
        try {
          const st = await api.pollPickerSession(session.id);
          if (st.mediaItemsSet) {
            if (pollRef.current) window.clearInterval(pollRef.current);
            pollRef.current = null;
            setPickerSession(null);
            const imp = await api.importPickerSession(session.id);
            trackJob(imp.job);
            showToast('Downloading your selected Google Photos locally...');
            setImportModal(false);
          }
        } catch {
          // keep polling briefly
        }
      }, 3000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not start Google Photos Picker session');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setImportModal(false)}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-[#12151c] border border-white/12 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">Import & Connect Photo Sources</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Non-destructive indexing — originals are never moved or altered.
            </p>
          </div>
          <button
            onClick={() => setImportModal(false)}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-white/[0.08] flex gap-1">
          {[
            { id: 'takeout', label: 'Google Takeout', icon: <Archive className="w-3.5 h-3.5" /> },
            { id: 'picker', label: 'Google Photos Picker API', icon: <CloudDownload className="w-3.5 h-3.5" /> },
            { id: 'local', label: 'Flickr Archive & Local', icon: <FolderOpen className="w-3.5 h-3.5" /> },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTab(t.id as 'takeout' | 'picker' | 'local');
                setError(null);
              }}
              className={`px-3.5 py-2 text-xs font-medium rounded-t-lg flex items-center gap-1.5 border-b-2 transition cursor-pointer ${
                tab === t.id
                  ? 'border-amber-400 text-amber-300 bg-white/[0.03]'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* TAB 1: GOOGLE TAKEOUT */}
          {tab === 'takeout' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-amber-500/8 border border-amber-500/20 text-xs text-zinc-300 leading-relaxed">
                <strong className="text-amber-300">Best for browsing your entire Google Photos library.</strong>{' '}
                Point Lumina at your unzipped <code className="text-amber-200">Takeout/Google Photos</code> folder
                (or a <code className="text-amber-200">.zip</code> file). Lumina automatically parses Google's{' '}
                <code>.supplemental-metadata.json</code> &amp; <code>.json</code> sidecars to preserve capture
                dates, GPS locations, captions, albums, and Google Photos Favorites.
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Takeout Folder or .zip Path</label>
                  <input
                    value={takeoutPath}
                    onChange={(e) => setTakeoutPath(e.target.value)}
                    placeholder="/path/to/Takeout/Google Photos"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-sm text-zinc-100 placeholder-zinc-600 focus:border-amber-500/50 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Source Label</label>
                  <input
                    value={takeoutName}
                    onChange={(e) => setTakeoutName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-sm text-zinc-100 focus:border-amber-500/50 focus:outline-none"
                  />
                </div>
                <button
                  disabled={submitting}
                  onClick={() => void submitSource('takeout', takeoutPath, takeoutName)}
                  className="w-full py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm transition cursor-pointer"
                >
                  {submitting ? 'Starting Import...' : 'Import Google Takeout'}
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: GOOGLE PHOTOS PICKER API */}
          {tab === 'picker' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/20 text-xs text-zinc-300 leading-relaxed">
                Pull up to <strong>2,000 photos per session</strong> directly from Google Photos using the official{' '}
                <strong className="text-sky-300">Google Photos Picker API</strong>. Lumina downloads your selected
                items locally immediately so they stay browsable after Google's 60-minute URL expiry.
              </div>

              {!googleStatus?.configured ? (
                <form onSubmit={handleSaveGoogleCreds} className="space-y-3">
                  <div className="text-xs text-zinc-400 space-y-1 bg-white/[0.03] p-3 rounded-lg border border-white/[0.07]">
                    <div className="font-semibold text-zinc-200 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-amber-400" /> One-Time Google Cloud OAuth Setup
                    </div>
                    <ol className="list-decimal list-inside space-y-0.5 text-[11px] text-zinc-400">
                      <li>In Google Cloud Console, enable <strong>Google Photos Picker API</strong>.</li>
                      <li>Create an OAuth 2.0 Client ID (Web application) and add Redirect URI:</li>
                    </ol>
                    <code className="block mt-1 px-2 py-1 rounded bg-black/50 text-amber-300 text-[11px] select-all">
                      {googleStatus?.redirect_uri || 'http://127.0.0.1:8000/api/google/callback'}
                    </code>
                  </div>

                  <input
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder="Google OAuth Client ID"
                    required
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
                  />
                  <input
                    type="password"
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                    placeholder="Google OAuth Client Secret"
                    required
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-100 text-xs font-semibold cursor-pointer"
                  >
                    Save Credentials Locally
                  </button>
                </form>
              ) : !googleStatus.connected ? (
                <div className="space-y-3">
                  <div className="text-xs text-zinc-400">
                    OAuth Client configured ({googleStatus.client_id_preview}). Sign in with Google to authorize the
                    Photos Picker scope.
                  </div>
                  <button
                    onClick={() => void handleGoogleSignIn()}
                    className="w-full py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-sm cursor-pointer"
                  >
                    Sign in with Google Photos
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                    <span className="text-xs text-emerald-300 flex items-center gap-2 font-medium">
                      <CheckCircle2 className="w-4 h-4" /> Google Photos Picker API Connected
                    </span>
                    <button
                      onClick={async () => {
                        const st = await api.disconnectGoogle();
                        setGoogleStatus(st);
                      }}
                      className="text-[11px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                    >
                      Disconnect
                    </button>
                  </div>

                  {pickerSession ? (
                    <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10 space-y-2.5 text-center">
                      <Loader2 className="w-6 h-6 text-amber-400 animate-spin mx-auto" />
                      <div className="text-sm font-medium text-zinc-100">
                        Waiting for your Google Photos selection...
                      </div>
                      <p className="text-xs text-zinc-400">
                        Pick photos in the Google Photos tab and click <strong>Done</strong>. Lumina will
                        automatically download them here.
                      </p>
                      <a
                        href={pickerSession.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-amber-300 hover:underline"
                      >
                        Re-open Google Photos Picker <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  ) : (
                    <button
                      onClick={() => void handleLaunchPicker()}
                      className="w-full py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CloudDownload className="w-4 h-4" /> Open Google Photos Picker (up to 2,000)
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: LOCAL & FLICKR ARCHIVE */}
          {tab === 'local' && (
            <div className="space-y-4">
              {flickrInfo?.available && (
                <div className="p-4 rounded-xl bg-gradient-to-r from-amber-500/12 to-orange-500/10 border border-amber-500/30 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-amber-200">
                      Organized Flickr Archive Detected
                    </div>
                    <div className="text-xs text-zinc-300 mt-0.5">
                      <code>{flickrInfo.path}</code> (reads <code>catalog.json</code> &amp; all albums in-place)
                    </div>
                  </div>
                  <button
                    disabled={submitting}
                    onClick={() =>
                      void submitSource('flickr_archive', flickrInfo.path, 'Organized Flickr Archive')
                    }
                    className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    {flickrInfo.already_connected ? 'Re-Sync Archive' : 'Connect Now'}
                  </button>
                </div>
              )}

              <div className="space-y-3 pt-1">
                <div className="text-xs font-semibold text-zinc-300">Add Any Local Photo Folder</div>
                <input
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                  placeholder="/path/to/Pictures/2025-Trips"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-sm text-zinc-100 placeholder-zinc-600 focus:border-amber-500/50 focus:outline-none"
                />
                <input
                  value={localName}
                  onChange={(e) => setLocalName(e.target.value)}
                  placeholder="Optional display name"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-white/10 text-sm text-zinc-100 placeholder-zinc-600 focus:border-amber-500/50 focus:outline-none"
                />
                <button
                  disabled={submitting}
                  onClick={() => void submitSource('local_folder', localPath, localName)}
                  className="w-full py-2 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-100 text-sm font-medium cursor-pointer"
                >
                  Scan Local Folder
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
