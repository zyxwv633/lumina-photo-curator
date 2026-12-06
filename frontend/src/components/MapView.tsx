import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import Supercluster, { type PointFeature } from 'supercluster';
import {
  Check,
  Compass,
  Globe2,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Sparkles,
  Star,
} from 'lucide-react';
import { api } from '../api/client';
import { useStudioStore } from '../store/useStudioStore';
import type { GeoPoint } from '../types';

type BasemapId = 'dark' | 'topo' | 'satellite';

const BASEMAPS: Record<
  BasemapId,
  { label: string; url: string; overlayUrl?: string; attribution: string; maxZoom: number }
> = {
  dark: {
    label: 'Dark Studio',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    overlayUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 16,
  },
  topo: {
    label: 'Terrain',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 18,
  },
  satellite: {
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    overlayUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 18,
  },
};

interface ClusterProps {
  photoId: string;
  thumbUrl: string;
  focalX: number;
  focalY: number;
  curatorScore: number;
  flag: string;
  rating: number;
  title: string;
  takenAt: string | null;
}

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export const MapView: React.FC = () => {
  const { summary, openLoupeForBbox, mapFocusTarget, clearMapFocusTarget } = useStudioStore();

  const [points, setPoints] = useState<GeoPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [basemap, setBasemap] = useState<BasemapId>('dark');
  const [filterYear, setFilterYear] = useState<string>('');
  const [onlyPicked, setOnlyPicked] = useState(false);
  const [onlyTopAI, setOnlyTopAI] = useState(false);
  const [drawerSort, setDrawerSort] = useState<'curator' | 'date'>('curator');
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [viewportBounds, setViewportBounds] = useState<[number, number, number, number]>([-180, -85, 180, 85]);
  const [zoom, setZoom] = useState(2);
  const [focusedClusterPhotos, setFocusedClusterPhotos] = useState<GeoPoint[] | null>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  // Fetch geotagged points whenever filters change
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFocusedClusterPhotos(null);
    api
      .getGeoPhotos({
        year: filterYear ? Number(filterYear) : undefined,
        flag: onlyPicked ? 'pick' : undefined,
        top_ai: onlyTopAI || undefined,
      })
      .then((res) => {
        if (!cancelled) {
          setPoints(res.points);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filterYear, onlyPicked, onlyTopAI]);

  // Build Supercluster index (picks the highest AI curator_score photo as each cluster's cover thumbnail!)
  const clusterIndex = useMemo(() => {
    const idx = new Supercluster<ClusterProps, ClusterProps>({
      radius: 62,
      maxZoom: 17,
      minZoom: 1,
      map: (props) => ({ ...props }),
      reduce: (acc, props) => {
        if (props.curatorScore > acc.curatorScore) {
          acc.photoId = props.photoId;
          acc.thumbUrl = props.thumbUrl;
          acc.focalX = props.focalX;
          acc.focalY = props.focalY;
          acc.curatorScore = props.curatorScore;
          acc.title = props.title;
        }
      },
    });

    const features: PointFeature<ClusterProps>[] = points.map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      properties: {
        photoId: p.id,
        thumbUrl: p.thumb_url,
        focalX: p.focal_x,
        focalY: p.focal_y,
        curatorScore: p.curator_score ?? 0,
        flag: p.flag,
        rating: p.rating,
        title: p.title,
        takenAt: p.taken_at,
      },
    }));
    idx.load(features);
    return idx;
  }, [points]);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [34, -40],
      zoom: 2,
      minZoom: 2,
      maxZoom: 18,
      worldCopyJump: true,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    const layerGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    markersLayerRef.current = layerGroup;

    const syncViewport = () => {
      const b = map.getBounds();
      setViewportBounds([
        Math.max(-180, b.getWest()),
        Math.max(-85, b.getSouth()),
        Math.min(180, b.getEast()),
        Math.min(85, b.getNorth()),
      ]);
      setZoom(Math.round(map.getZoom()));
    };

    map.on('moveend zoomend', syncViewport);
    syncViewport();

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      overlayLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Re-measure Leaflet canvas when drawer toggles
  useEffect(() => {
    const t = window.setTimeout(() => mapRef.current?.invalidateSize(), 120);
    return () => window.clearTimeout(t);
  }, [drawerOpen]);

  // Fly to a target coordinate when jumped from Loupe View's mini-map
  useEffect(() => {
    if (!mapFocusTarget || !mapRef.current) return;
    mapRef.current.setView([mapFocusTarget.lat, mapFocusTarget.lon], mapFocusTarget.zoom ?? 14, {
      animate: true,
    });
    clearMapFocusTarget();
  }, [mapFocusTarget, clearMapFocusTarget]);

  // Swap basemap tiles cleanly (base + optional place-labels overlay)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }
    if (overlayLayerRef.current) {
      map.removeLayer(overlayLayerRef.current);
      overlayLayerRef.current = null;
    }
    const cfg = BASEMAPS[basemap];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
      maxNativeZoom: cfg.maxZoom,
    }).addTo(map);
    if (cfg.overlayUrl) {
      overlayLayerRef.current = L.tileLayer(cfg.overlayUrl, {
        maxZoom: cfg.maxZoom,
        maxNativeZoom: cfg.maxZoom,
        opacity: basemap === 'dark' ? 0.85 : 0.78,
      }).addTo(map);
    }
  }, [basemap]);

  const pointById = useMemo(() => {
    const m = new Map<string, GeoPoint>();
    for (const p of points) m.set(p.id, p);
    return m;
  }, [points]);

  const handleOpenPhoto = useCallback(
    (photoId: string) => {
      const [w, s, e, n] = viewportBounds;
      void openLoupeForBbox(photoId, `${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`, {
        year: filterYear ? Number(filterYear) : undefined,
        flag: onlyPicked ? 'pick' : undefined,
        sort: drawerSort === 'curator' ? 'curator_desc' : 'date_desc',
      });
    },
    [viewportBounds, openLoupeForBbox, filterYear, onlyPicked, drawerSort]
  );

  // Render photo-thumbnail markers for visible clusters & single points
  useEffect(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (!points.length) return;

    const clusters = clusterIndex.getClusters(viewportBounds, Math.max(1, Math.min(17, zoom)));

    for (const feat of clusters) {
      const [lon, lat] = feat.geometry.coordinates;
      const props = feat.properties as ClusterProps & {
        cluster?: boolean;
        cluster_id?: number;
        point_count?: number;
      };

      const isCluster = Boolean(props.cluster && props.point_count && props.point_count > 1);
      const count = props.point_count || 1;
      const posX = Math.round((props.focalX ?? 0.5) * 100);
      const posY = Math.round((props.focalY ?? 0.5) * 100);

      const html = isCluster
        ? `<div class="lumina-pin lumina-pin-cluster">
             <div class="lumina-pin-stack"></div>
             <img src="${props.thumbUrl}" alt="" style="object-position:${posX}% ${posY}%" />
             <span class="lumina-pin-badge">${formatCount(count)}</span>
           </div>`
        : `<div class="lumina-pin lumina-pin-single ${props.flag === 'pick' ? 'lumina-pin-picked' : ''}">
             <img src="${props.thumbUrl}" alt="" style="object-position:${posX}% ${posY}%" />
             ${props.flag === 'pick' ? '<span class="lumina-pin-dot"></span>' : ''}
           </div>`;

      const icon = L.divIcon({
        html,
        className: 'lumina-pin-wrapper',
        iconSize: isCluster ? [56, 56] : [46, 46],
        iconAnchor: isCluster ? [28, 28] : [23, 23],
      });

      const marker = L.marker([lat, lon], { icon });
      marker.on('click', () => {
        if (isCluster && props.cluster_id !== undefined) {
          const expZoom = Math.min(clusterIndex.getClusterExpansionZoom(props.cluster_id), 18);
          if (expZoom > map.getZoom() && map.getZoom() < 17) {
            setFocusedClusterPhotos(null);
            map.flyTo([lat, lon], expZoom, { duration: 0.55 });
          } else {
            // At max zoom (same GPS spot): focus this exact cluster in the right drawer
            const leaves = clusterIndex.getLeaves(props.cluster_id, 200);
            const leafPoints = leaves
              .map((l) => pointById.get(l.properties.photoId))
              .filter((p): p is GeoPoint => Boolean(p));
            setFocusedClusterPhotos(leafPoints);
          }
        } else {
          handleOpenPhoto(props.photoId);
        }
      });
      marker.addTo(layer);
    }
  }, [clusterIndex, viewportBounds, zoom, points.length, pointById, handleOpenPhoto]);

  const fitAllPoints = useCallback(() => {
    const map = mapRef.current;
    if (!map || !points.length) return;
    setFocusedClusterPhotos(null);
    const lats = points.map((p) => p.lat);
    const lons = points.map((p) => p.lon);
    const bounds = L.latLngBounds(
      [Math.min(...lats), Math.min(...lons)],
      [Math.max(...lats), Math.max(...lons)]
    );
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 12 });
  }, [points]);

  // Visible photos inside current viewport (or clicked same-spot cluster)
  const visiblePhotos = useMemo(() => {
    if (focusedClusterPhotos) return focusedClusterPhotos;
    const [w, s, e, n] = viewportBounds;
    const inside = points.filter((p) => {
      const latOk = p.lat >= s && p.lat <= n;
      const lonOk = w <= e ? p.lon >= w && p.lon <= e : p.lon >= w || p.lon <= e;
      return latOk && lonOk;
    });
    if (drawerSort === 'date') {
      return [...inside].sort((a, b) => (b.taken_at || '').localeCompare(a.taken_at || ''));
    }
    return inside; // already sorted by curator_score DESC from API
  }, [points, viewportBounds, drawerSort, focusedClusterPhotos]);

  const years = summary?.years || [];

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Top Map Toolbar */}
      <header className="min-h-14 px-4 py-2 border-b border-white/[0.07] bg-[#0e1014] flex flex-wrap items-center justify-between gap-3 z-20">
        <div className="flex items-center gap-2.5">
          <Globe2 className="w-4 h-4 text-emerald-400" />
          <h1 className="text-sm font-semibold text-zinc-100">World Photo Map</h1>
          <span className="text-xs text-zinc-500 tabular-nums">
            {loading ? 'Loading GPS index...' : `${points.length.toLocaleString()} geotagged photos`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Year Filter */}
          <select
            value={filterYear}
            onChange={(e) => setFilterYear(e.target.value)}
            className="px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.09] text-xs text-zinc-200 cursor-pointer"
          >
            <option value="" className="bg-zinc-900">All Years</option>
            {years.map((y) => (
              <option key={y.year} value={y.year} className="bg-zinc-900">
                {y.year}
              </option>
            ))}
          </select>

          {/* Quick Triage Filters */}
          <button
            onClick={() => setOnlyPicked((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border flex items-center gap-1 transition cursor-pointer ${
              onlyPicked
                ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                : 'bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Check className="w-3.5 h-3.5" /> Picked
          </button>

          <button
            onClick={() => setOnlyTopAI((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border flex items-center gap-1 transition cursor-pointer ${
              onlyTopAI
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                : 'bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" /> Top AI
          </button>

          {/* Basemap Switcher */}
          <div className="flex items-center gap-0.5 bg-white/[0.04] p-0.5 rounded-lg border border-white/[0.08]">
            {(Object.keys(BASEMAPS) as BasemapId[]).map((id) => (
              <button
                key={id}
                onClick={() => setBasemap(id)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer flex items-center gap-1 ${
                  basemap === id ? 'bg-white/14 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {id === 'dark' && <Layers className="w-3 h-3" />}
                {BASEMAPS[id].label}
              </button>
            ))}
          </div>

          <button
            onClick={fitAllPoints}
            className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
            title="Fit map to all geotagged photos"
          >
            <Maximize2 className="w-3.5 h-3.5" /> Fit All
          </button>

          <button
            onClick={() => setDrawerOpen((o) => !o)}
            className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-300 cursor-pointer"
            title={drawerOpen ? 'Hide photo drawer' : 'Show photo drawer'}
          >
            {drawerOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* Main Split: Interactive Map + Live Viewport Photo Drawer */}
      <div className="flex-1 flex min-h-0 relative">
        <div className="flex-1 relative bg-[#0a0c10] min-w-[260px]">
          <div ref={mapContainerRef} className="w-full h-full z-10" />
          {loading && (
            <div className="absolute inset-0 z-20 bg-black/45 backdrop-blur-[1px] flex items-center justify-center">
              <div className="px-4 py-2.5 rounded-xl bg-[#13161e] border border-white/10 text-xs text-zinc-200 flex items-center gap-2 shadow-2xl">
                <Loader2 className="w-4 h-4 text-amber-400 animate-spin" /> Loading geotagged photos...
              </div>
            </div>
          )}
        </div>

        {/* Right Side: Live Viewport Photos Drawer */}
        {drawerOpen && (
        <aside className="w-72 lg:w-80 xl:w-96 shrink-0 border-l border-white/[0.08] bg-[#101217] flex flex-col min-h-0">
          <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-amber-400" />
                {focusedClusterPhotos ? 'Selected Location' : 'In Map View'}
              </div>
              <div className="text-[11px] text-zinc-500 tabular-nums">
                {visiblePhotos.length.toLocaleString()} photos
                {focusedClusterPhotos && (
                  <button
                    onClick={() => setFocusedClusterPhotos(null)}
                    className="ml-2 text-amber-300 hover:underline cursor-pointer"
                  >
                    Show entire map
                  </button>
                )}
              </div>
            </div>

            <select
              value={drawerSort}
              onChange={(e) => setDrawerSort(e.target.value as 'curator' | 'date')}
              className="px-2 py-1 rounded-md bg-white/[0.05] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer"
            >
              <option value="curator" className="bg-zinc-900">Best AI</option>
              <option value="date" className="bg-zinc-900">Newest</option>
            </select>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5">
            {visiblePhotos.length === 0 ? (
              <div className="text-center text-xs text-zinc-500 mt-16 px-4 space-y-2">
                <MapPin className="w-7 h-7 text-zinc-600 mx-auto" />
                <div>No geotagged photos in this map region. Pan or zoom out to explore.</div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  {visiblePhotos.slice(0, 120).map((p) => (
                    <div
                      key={p.id}
                      onClick={() => handleOpenPhoto(p.id)}
                      className="group relative aspect-square rounded-lg overflow-hidden bg-zinc-900 border border-white/[0.07] hover:border-amber-400/70 cursor-pointer"
                      title={`${p.title}${p.taken_at ? ` · ${p.taken_at.slice(0, 10)}` : ''}`}
                    >
                      <img
                        src={p.thumb_url}
                        alt={p.title}
                        loading="lazy"
                        style={{
                          objectPosition: `${Math.round(p.focal_x * 100)}% ${Math.round(p.focal_y * 100)}%`,
                        }}
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                      />
                      {p.curator_score !== null && (
                        <span className="absolute top-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[9px] font-bold text-amber-300 tabular-nums">
                          {Math.round(p.curator_score)}
                        </span>
                      )}
                      {p.flag === 'pick' && (
                        <span className="absolute bottom-1 left-1 w-3.5 h-3.5 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}
                      {p.rating > 0 && (
                        <span className="absolute bottom-1 right-1 px-1 rounded bg-black/70 text-[9px] text-amber-400 flex items-center gap-0.5">
                          {p.rating}
                          <Star className="w-2 h-2 fill-current" />
                        </span>
                      )}
                      {/* Hover button to fly map directly to this exact GPS point */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          mapRef.current?.flyTo([p.lat, p.lon], Math.max(mapRef.current.getZoom(), 14), {
                            duration: 0.5,
                          });
                        }}
                        className="absolute top-1 left-1 p-1 rounded bg-black/70 text-zinc-200 hover:text-amber-300 opacity-0 group-hover:opacity-100 transition cursor-pointer"
                        title="Locate on map"
                      >
                        <MapPin className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
                {visiblePhotos.length > 120 && (
                  <div className="text-center text-[11px] text-zinc-500 py-3">
                    Showing top 120 of {visiblePhotos.length.toLocaleString()} in view — zoom in to narrow down.
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
        )}
      </div>
    </div>
  );
};
