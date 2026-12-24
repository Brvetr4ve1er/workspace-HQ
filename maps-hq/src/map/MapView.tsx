import { useEffect, useRef, useState } from 'react';
import { Map as MLMap, Marker, addProtocol, setWorkerUrl, type GeoJSONSource, type MapLayerMouseEvent } from 'maplibre-gl';
// maplibre v6 ships its worker as a separate ESM file; Vite must emit it as an asset.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FeatureCollection } from 'geojson';
import { ARC, skyFor } from './style';
import { addTerrain } from './terrain';
import type { Google3D } from './google3d';
import type { Basemap } from '../providers/basemaps';
import type { Ground } from '../providers/types';
import type { Footprints } from '../world/real';
import { markerSvg } from './markers';
import type { Job, World } from '../world/model';
import { useUi } from '../ui/store';
import { buildGround } from '../world/ground';

let pmtilesRegistered = false;
function ensurePmtiles() {
  if (pmtilesRegistered) return;
  setWorkerUrl(workerUrl);
  addProtocol('pmtiles', new Protocol().tile);
  pmtilesRegistered = true;
}

const OVERTURE_CREDIT = 'Buildings: <a href="https://overturemaps.org">Overture Maps</a>, © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, Google Open Buildings, Microsoft';
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

function districtsGeo(w: World): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: w.districts.filter((d) => d.ring).map((d) => ({
      type: 'Feature', properties: { id: d.id, kind: d.kind },
      geometry: { type: 'Polygon', coordinates: [d.ring!] },
    })),
  };
}
function routesGeo(w: World): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: w.districts.filter((d) => d.fixer).map((d) => ({
      type: 'Feature', properties: { id: d.id },
      geometry: { type: 'LineString', coordinates: [d.center, d.fixer!] },
    })),
  };
}
function buildingsGeo(w: World): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: w.buildings.map((b) => ({
      type: 'Feature',
      properties: { id: b.projectId, height: b.height, risk: b.risk, smoke: b.smoke, dormant: b.dormant, scaffold: b.scaffold },
      geometry: { type: 'Polygon', coordinates: [b.ring] },
    })),
  };
}

/** The drawn city's own land. With ground 'real' none of it is drawn: the real place shows instead. */
const DRAWN_GROUND = ['plateau', 'plateau-edge', 'contours', 'plazas', 'plazas-edge', 'roads-casing', 'roads', 'fabric'];

type Props = {
  world: World; jobs: Job[]; basemap: Basemap; ground: Ground; terrain: boolean; backdrop: Footprints | null;
  onMap?: (m: MLMap) => void; onTileError?: (status: number) => void;
  /** Google's 3D city did not come: the reason, in words. The caller swaps the basemap. */
  onNo3D?: (message: string) => void;
};

export function MapView({ world, jobs, basemap, ground, terrain, backdrop, onMap, onTileError, onNo3D }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const [ready, setReady] = useState(false);
  const [credits, setCredits] = useState<string[]>([]);
  const photo = basemap.google3d; // the photographed city: the work layers turn into washes and beacons over it
  const select = useUi((s) => s.select);
  const selected = useUi((s) => s.selected);
  const selJob = selected?.kind === 'job' ? selected.id : null; // a session selected must not rebuild these markers

  useEffect(() => {
    ensurePmtiles();
    const map = new MLMap({
      container: el.current!, style: basemap.style, center: world.hq, zoom: 13.4, pitch: 52, bearing: -14,
      maxPitch: 75, attributionControl: { compact: !basemap.google },
    });
    mapRef.current = map;
    let g3d: Google3D | null = null;
    let gone = false;
    map.on('error', (e) => {
      const status = (e.error as { status?: number } | undefined)?.status;
      if (status === 401 || status === 403 || status === 429) onTileError?.(status);
    });
    // 'style.load', not 'load': the work layers must draw even when the tile host is down or blocked
    map.once('style.load', () => {
      for (const id of ['plateau', 'contours', 'roads', 'walls', 'plazas', 'fabric', 'windows', 'glow', 'districts', 'routes', 'backdrop', 'buildings']) {
        map.addSource(id, { type: 'geojson', data: EMPTY, ...(id === 'backdrop' && ground === 'real' ? { attribution: OVERTURE_CREDIT } : {}) });
      }
      // the city's own ground: a plateau over the real map, so it reads as a place with or without tiles
      map.addLayer({ id: 'plateau', type: 'fill', source: 'plateau', paint: { 'fill-color': '#0C1828', 'fill-opacity': 0.94 } });
      map.addLayer({ id: 'plateau-edge', type: 'line', source: 'plateau', paint: { 'line-color': ARC.brass, 'line-width': 2, 'line-opacity': 0.45, 'line-blur': 1 } });
      map.addLayer({ id: 'contours', type: 'line', source: 'contours', paint: {
        'line-color': ARC.brass, 'line-opacity': ['case', ['get', 'major'], 0.22, 0.09],
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, ['case', ['get', 'major'], 1, 0.5], 17, ['case', ['get', 'major'], 2, 1]] } });
      map.addLayer({ id: 'district-fill', type: 'fill', source: 'districts', paint: { 'fill-color': '#132A44', 'fill-opacity': 0.9 } });
      map.addLayer({ id: 'plazas', type: 'fill', source: 'plazas', paint: { 'fill-color': '#1D3654', 'fill-opacity': 0.95 } });
      map.addLayer({ id: 'plazas-edge', type: 'line', source: 'plazas', paint: { 'line-color': ARC.brass, 'line-opacity': 0.5, 'line-width': 1 } });
      const roadW = (a: number, b: number) => ['interpolate', ['exponential', 1.6], ['zoom'], 12, a, 17, b] as unknown as number;
      // zoom must be the outermost expression: one interpolate, a match per stop
      const byRank = (w12: Record<string, number>, w17: Record<string, number>, dflt: [number, number]) => ['interpolate', ['exponential', 1.6], ['zoom'],
        12, ['match', ['get', 'rank'], ...Object.entries(w12).flat(), dflt[0]],
        17, ['match', ['get', 'rank'], ...Object.entries(w17).flat(), dflt[1]]] as unknown as number;
      map.addLayer({ id: 'roads-casing', type: 'line', source: 'roads', filter: ['!=', ['get', 'rank'], 'track'], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#060D16', 'line-width': byRank({ ring: 4, avenue: 3 }, { ring: 26, avenue: 20 }, [1.2, 9]) } });
      map.addLayer({ id: 'roads', type: 'line', source: 'roads', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['match', ['get', 'rank'], 'street', '#2A3E58', 'track', ARC.brassDim, ARC.brass],
          'line-opacity': ['match', ['get', 'rank'], 'track', 0.45, 'street', 0.9, 0.75],
          'line-width': byRank({ ring: 2, avenue: 1.5, track: 0.6 }, { ring: 16, avenue: 12, track: 3 }, [0.6, 5]),
          'line-dasharray': ['match', ['get', 'rank'], 'track', ['literal', [2, 2]], ['literal', [1, 0]]] as unknown as number[],
        } });
      map.addLayer({ id: 'walls', type: 'line', source: 'walls', layout: { 'line-join': 'round' }, paint: { 'line-color': ARC.brass, 'line-width': roadW(1.5, 6), 'line-opacity': 0.85 } });
      map.addLayer({ id: 'routes', type: 'line', source: 'routes', layout: { 'line-cap': 'round' }, paint: { 'line-color': ARC.brass, 'line-width': 1.6, 'line-opacity': 0.55, 'line-dasharray': [1, 2.5] } });
      map.addLayer({ id: 'glow', type: 'fill', source: 'glow', paint: { 'fill-color': ARC.red, 'fill-opacity': 0.28, 'fill-antialias': false } });
      map.addLayer({ id: 'fabric', type: 'fill-extrusion', source: 'fabric', paint: {
        'fill-extrusion-color': ['case', ['has', 'ruin'], '#1A2433', '#1B3048'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.95 } });
      map.addLayer({ id: 'backdrop', type: 'fill-extrusion', source: 'backdrop', paint: {
        'fill-extrusion-color': basemap.google ? '#7C8CA0' : '#33475F', 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.8 } });
      map.addLayer({
        id: 'buildings', type: 'fill-extrusion', source: 'buildings',
        paint: {
          'fill-extrusion-color': ['case',
            ['get', 'smoke'], ground === 'real' ? '#C4483C' : '#8A3A33',
            ['get', 'dormant'], '#2A384C',
            ['interpolate', ['linear'], ['get', 'risk'], 0, ground === 'real' ? '#D8C79A' : '#5C7391', 4, ground === 'real' ? '#DDB45C' : '#A6823F', 10, ARC.brass]],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-opacity': 1,
          'fill-extrusion-vertical-gradient': true,
        },
      });
      map.addLayer({ id: 'windows', type: 'fill-extrusion', source: 'windows', paint: {
        'fill-extrusion-color': '#FFD98A', 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-opacity': 0.9 } });
      map.addLayer({ id: 'buildings-scaffold', type: 'line', source: 'buildings', filter: ['==', ['get', 'scaffold'], true], paint: { 'line-color': ARC.brass, 'line-width': 1.4, 'line-dasharray': [1, 1] } });
      if (ground === 'real') {
        for (const id of DRAWN_GROUND) map.setLayoutProperty(id, 'visibility', 'none');
        map.setPaintProperty('district-fill', 'fill-opacity', 0.18);
      }
      if (terrain) addTerrain(map, 'plateau');
      if (ground === 'real') {
        // the real names go over the real buildings, or half of every word is behind a roof
        for (const l of map.getStyle().layers) if (l.type === 'symbol') map.moveLayer(l.id);
        // open for five seconds, then folded behind its (i): what OpenStreetMap asks for on a small screen
        window.setTimeout(() => {
          const box = el.current?.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
          box?.removeAttribute('open'); box?.classList.remove('maplibregl-compact-show');
        }, 5000);
      }
      if (photo) {
        map.setLayoutProperty('windows', 'visibility', 'none');
        map.setPaintProperty('district-fill', 'fill-color', ARC.brass); // a wash, not a slab: the streets stay readable
        map.setPaintProperty('district-fill', 'fill-opacity', 0.14);
        map.setPaintProperty('buildings', 'fill-extrusion-opacity', 0.62); // a beacon you can see the real building through
        // loaded only here: deck.gl is bigger than the rest of the map together
        import('./google3d').then(({ attachGoogle3D }) => {
          if (gone) return;
          g3d = attachGoogle3D(map, { key: photo.key, beforeId: 'district-fill', groundAt: () => world.hq, onCredits: setCredits, onError: (msg) => onNo3D?.(msg) });
        }).catch(() => { if (!gone) onNo3D?.('The Google 3D layer could not start.'); });
      }
      try {
        map.setLight({ anchor: 'map', color: '#FFE8C2', intensity: photo ? 0.3 : 0.45, position: [1.3, 210, 35] });
        map.setSky(skyFor(!!photo));
      } catch { /* older engines: flat light, no sky */ }
      map.on('click', 'buildings', (e: MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id === 'string') select({ kind: 'building', id });
      });
      map.on('mouseenter', 'buildings', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'buildings', () => { map.getCanvas().style.cursor = ''; });
      // painted names shrink with the city when zoomed out, so districts never talk over each other
      const scale = () => {
        const fit = Math.min(1, (el.current?.clientWidth ?? 1200) / 1100); // a phone gets smaller names
        el.current?.style.setProperty('--label-scale', String(fit * Math.min(1.15, Math.max(0.55, 2 ** (map.getZoom() - 15.4)))));
      };
      scale();
      map.on('zoom', scale);
      onMap?.(map);
      setReady(true);
    });
    return () => { gone = true; setReady(false); g3d?.remove(); markers.current.forEach((m) => m.remove()); map.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Frame the whole city once, on the first world read.
  const framed = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || framed.current) return;
    framed.current = true;
    const pts = [world.hq, ...world.districts.map((d) => d.center), ...world.buildings.map((b) => b.at)];
    const lng = pts.map((p) => p[0]), lat = pts.map((p) => p[1]);
    map.fitBounds([[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]], { padding: map.getContainer().clientWidth < 720 ? { top: 150, bottom: 390, left: 40, right: 40 } : { top: 140, bottom: 80, left: 300, right: 360 }, pitch: 50, bearing: -14, duration: 0, maxZoom: 15.5 });
  }, [world, ready]);

  // Geometry.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const g = buildGround(world);
    for (const [id, data] of Object.entries(g)) (map.getSource(id) as GeoJSONSource).setData(data);
    (map.getSource('districts') as GeoJSONSource).setData(districtsGeo(world));
    (map.getSource('routes') as GeoJSONSource).setData(routesGeo(world));
    (map.getSource('buildings') as GeoJSONSource).setData(buildingsGeo(world));
  }, [world, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('backdrop') as GeoJSONSource).setData(backdrop ?? EMPTY);
    // the tiles' own buildings would stand inside the same real ones
    if (map.getLayer('buildings-real')) map.setLayoutProperty('buildings-real', 'visibility', backdrop ? 'none' : 'visible');
  }, [backdrop, ready]);

  // DOM markers: jobs, fixers, district name cards, HQ. Text goes in through textContent only.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    markers.current.forEach((m) => m.remove());
    const out: Marker[] = [];

    for (const d of world.districts) {
      const card = document.createElement('div');
      card.className = `district-card k-${d.kind}`;
      const name = document.createElement('div'); name.className = 'dc-name'; name.textContent = d.name;
      const prog = document.createElement('div'); prog.className = 'dc-prog';
      prog.textContent = d.progress.need ? `${d.progress.have}/${d.progress.need} ${d.progress.word}` : 'no repos yet';
      card.append(name, prog);
      out.push(new Marker({ element: card, anchor: 'center', pitchAlignment: 'map', rotationAlignment: 'map' }).setLngLat(d.labelAt).addTo(map));
      if (d.fixer) {
        const f = document.createElement('button');
        f.className = 'mk mk-fixer'; f.type = 'button';
        f.innerHTML = markerSvg('fixer', 'brass');
        f.title = d.fixerLabel ?? `${d.name} (fixer)`;
        f.setAttribute('aria-label', f.title);
        out.push(new Marker({ element: f, anchor: 'bottom' }).setLngLat(d.fixer).addTo(map));
      }
    }
    const hq = document.createElement('div');
    hq.className = 'mk mk-hq';
    hq.innerHTML = markerSvg('hq', 'cyan');
    hq.title = world.hqLabel;
    out.push(new Marker({ element: hq, anchor: 'bottom' }).setLngLat(world.hq).addTo(map));

    for (const j of jobs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `mk mk-job k-${j.kind} u-${j.urgency}${selJob === j.id ? ' is-sel' : ''}`;
      b.innerHTML = markerSvg(j.kind, j.urgency);
      b.title = j.title;
      b.setAttribute('aria-label', j.title);
      b.addEventListener('click', (e) => { e.stopPropagation(); select({ kind: 'job', id: j.id }); });
      out.push(new Marker({ element: b, anchor: 'center' }).setLngLat(j.at).addTo(map));
    }
    markers.current = out;
  }, [world, jobs, ready, selJob, select]);

  // Fly to a job or a repo, once per selection: a fresh read of the world must not move the camera.
  const flown = useRef<typeof selected>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!selected) flown.current = null;
    if (!map || !ready || !selected || selected.kind === 'crew' || flown.current === selected) return;
    const at = selected.kind === 'job'
      ? world.jobs.find((j) => j.id === selected.id)?.at
      : world.buildings.find((b) => b.projectId === selected.id)?.at;
    if (!at) return;
    flown.current = selected;
    map.easeTo({ center: at, zoom: Math.max(map.getZoom(), 15.4), duration: 700 });
  }, [selected, ready, world]);

  return (
    <>
      <div ref={el} className={photo ? 'map is-photo' : 'map'} />
      {photo && (
        <div className="google-credit"><strong translate="no">Google Maps</strong> {credits.join('; ')}</div>
      )}
    </>
  );
}
