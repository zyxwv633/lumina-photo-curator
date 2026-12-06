import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { ArrowRight, Compass, ExternalLink, Globe2, Loader2, MapPin } from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore } from '../store/useStudioStore';
import type { Photo, ReverseGeoResult } from '../types';

function formatDist(km: number | null | undefined): string {
  if (km === null || km === undefined) return '';
  if (km < 0.05) return 'same spot';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

export const MiniLocationMap: React.FC<{ photoId: string; lat: number; lon: number }> = ({
  photoId,
  lat,
  lon,
}) => {
  const { jumpToMapLocation, browseNearby } = useStudioStore();
  const [geo, setGeo] = useState<ReverseGeoResult | null>(null);
  const [loadingGeo, setLoadingGeo] = useState(true);
  const [nearby, setNearby] = useState<{ total: number; photos: Photo[] }>({ total: 0, photos: [] });
  const [style, setStyle] = useState<'topo' | 'satellite'>('topo');

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);

  // Reverse geocode (cached in backend SQLite) + fetch nearby preview strip
  useEffect(() => {
    let cancelled = false;
    setLoadingGeo(true);
    setGeo(null);
    setNearby({ total: 0, photos: [] });

    api
      .reverseGeocode(lat, lon)
      .then((res) => {
        if (!cancelled) {
          setGeo(res);
          setLoadingGeo(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadingGeo(false);
      });

    api
      .getNearbyPhotos(photoId, 5, 8)
      .then((res) => {
        if (!cancelled) setNearby({ total: res.total, photos: res.photos });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [photoId, lat, lon]);

  // Init Leaflet mini-map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [lat, lon],
      zoom: 13,
      minZoom: 3,
      maxZoom: 18,
      zoomControl: false,
      attributionControl: false,
    });

    const marker = L.circleMarker([lat, lon], {
      radius: 7,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '#f59e0b',
      fillOpacity: 1,
    }).addTo(map);

    mapRef.current = map;
    markerRef.current = marker;

    return () => {
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      markerRef.current = null;
    };
  }, []);

  // Recenter smoothly when switching photos in Loupe
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    marker.setLatLng([lat, lon]);
    map.setView([lat, lon], 13, { animate: false });
  }, [lat, lon]);

  // Basemap tiles (free Esri World Topo / World Imagery)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) map.removeLayer(tileRef.current);
    const url =
      style === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}';
    tileRef.current = L.tileLayer(url, { maxZoom: 18, maxNativeZoom: 18 }).addTo(map);
  }, [style]);

  const locationLabel = geo?.city_line || geo?.precise || `${lat.toFixed(3)}, ${lon.toFixed(3)}`;
  const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-amber-400" /> Location
        </div>
        <button
          onClick={() => jumpToMapLocation(lat, lon, 14)}
          className="text-[11px] text-amber-300 hover:text-amber-200 flex items-center gap-1 cursor-pointer"
          title="Open this location on the full World Map"
        >
          <Globe2 className="w-3 h-3" /> World Map
        </button>
      </div>

      <div className="rounded-xl overflow-hidden bg-white/[0.03] border border-white/[0.08]">
        {/* Interactive Mini-Map */}
        <div className="relative h-36 w-full bg-[#0a0c10]">
          <div ref={containerRef} className="w-full h-full z-10" />
          <div className="absolute top-2 right-2 z-[400] flex items-center gap-0.5 bg-black/75 backdrop-blur p-0.5 rounded-md border border-white/15">
            <button
              onClick={() => setStyle('topo')}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                style === 'topo' ? 'bg-amber-400 text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              Map
            </button>
            <button
              onClick={() => setStyle('satellite')}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                style === 'satellite' ? 'bg-amber-400 text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              Sat
            </button>
          </div>
        </div>

        {/* City & Precise Address (clickable -> Google Maps in new tab) */}
        <a
          href={googleMapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          title="Open exact location in Google Maps"
          className="block p-2.5 space-y-1 hover:bg-white/[0.04] transition group/addr cursor-pointer"
        >
          {loadingGeo ? (
            <div className="text-[11px] text-zinc-400 flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin text-amber-400" /> Resolving place name...
            </div>
          ) : geo && (geo.city_line || geo.precise || geo.full_address) ? (
            <>
              {geo.city_line && (
                <div className="text-xs font-medium text-zinc-100 group-hover/addr:text-amber-300 leading-snug flex items-start justify-between gap-1.5 transition">
                  <span>{geo.city_line}</span>
                  <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 text-zinc-500 group-hover/addr:text-amber-300 transition" />
                </div>
              )}
              {geo.precise && (
                <div className="text-[11px] text-zinc-300 group-hover/addr:underline leading-snug">
                  {geo.precise}
                </div>
              )}
              {!geo.city_line && !geo.precise && geo.full_address && (
                <div className="text-[11px] text-zinc-200 group-hover/addr:text-amber-300 leading-snug flex items-start justify-between gap-1.5">
                  <span>{geo.full_address}</span>
                  <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 text-zinc-500 group-hover/addr:text-amber-300" />
                </div>
              )}
            </>
          ) : (
            <div className="text-[11px] text-zinc-400 group-hover/addr:text-amber-300 flex items-center justify-between">
              <span>Open in Google Maps</span>
              <ExternalLink className="w-3 h-3" />
            </div>
          )}

          <div className="text-[10px] font-mono text-zinc-500 pt-0.5">
            {lat.toFixed(5)}, {lon.toFixed(5)}
          </div>
        </a>

        {/* Nearby Photos Strip + Browse Nearby CTA */}
        <div className="px-2.5 pb-2.5 pt-2 border-t border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400 flex items-center gap-1">
              <Compass className="w-3 h-3 text-emerald-400" />
              {nearby.total > 0 ? `${nearby.total.toLocaleString()} nearby (5 km)` : 'Nearby photos'}
            </span>
            <button
              onClick={() => browseNearby(lat, lon, 5, locationLabel)}
              className="px-2 py-0.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[11px] font-medium text-emerald-300 flex items-center gap-1 transition cursor-pointer"
            >
              Browse Nearby <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {nearby.photos.length > 0 && (
            <div className="grid grid-cols-4 gap-1.5">
              {nearby.photos.slice(0, 8).map((np) => (
                <button
                  key={np.id}
                  onClick={() => browseNearby(lat, lon, 5, locationLabel)}
                  className="relative aspect-square rounded overflow-hidden border border-white/10 hover:border-emerald-400 transition cursor-pointer"
                  title={`${np.title || np.filename} (${formatDist(np.distance_km)})`}
                >
                  <img src={np.thumb_url} alt={np.title} className="w-full h-full object-cover" />
                  <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-[8.5px] font-mono text-emerald-300">
                    {formatDist(np.distance_km)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
