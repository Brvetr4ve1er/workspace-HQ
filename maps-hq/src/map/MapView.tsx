import { useEffect, useRef, useState } from 'react';
import { Map as MLMap, Marker, addProtocol, setWorkerUrl, type GeoJSONSource, type MapLayerMouseEvent } from 'maplibre-gl';
// maplibre v6 ships its worker as a separate ESM file; Vite must emit it as an asset.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FeatureCollection } from 'geojson';
import { ARC, basemapStyle, pickBasemap, skyFor } from './style';
import { attachGoogle3D, googleKey, type Google3D } from './google3d';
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

// the drawn city's own ground; hidden while Google's real city shows
const DRAWN = ['plateau', 'plateau-edge', 'contours', 'plazas', 'plazas-edge', 'roads-casing', 'roads', 'fabric', 'windows'];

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

type Props = { world: World; jobs: Job[]; onMap?: (m: MLMap) => void };

export function MapView({ world, jobs, onMap }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const [ready, setReady] = useState(false);
  const [credits, setCredits] = useState<string[]>([]);
  const [tileError, setTileError] = useState<string | null>(null);
  const src = pickBasemap();
  const real = src === 'google3d'; // the real city: our drawn ground steps aside, the work layers stay
  const select = useUi((s) => s.select);
  const selected = useUi((s) => s.selected);

  useEffect(() => {
    ensurePmtiles();
    const map = new MLMap({
      container: el.current!, style: basemapStyle(), center: world.hq, zoom: 13.4, pitch: 52, bearing: -14,
      maxPitch: 75, attributionControl: { compact: true },
    });
    mapRef.current = map;
    let g3d: Google3D | null = null;
    // 'style.load', not 'load': the work layers must draw even when the tile host is down or blocked
    map.once('style.load', () => {
      for (const id of ['plateau', 'contours', 'roads', 'walls', 'plazas', 'fabric', 'windows', 'glow', 'districts', 'routes', 'buildings']) {
        map.addSource(id, { type: 'geojson', data: EMPTY });
      }
      // the drawn city (ground, streets, fabric, lit floors) only exists without Google's real one
      const drawn = { layout: { visibility: real ? 'none' : 'visible' } } as const;
      // the city's own ground: a plateau over the real map, so it reads as a place with or without tiles
      map.addLayer({ ...drawn, id: 'plateau', type: 'fill', source: 'plateau', paint: { 'fill-color': '#0C1828', 'fill-opacity': 0.94 } });
      map.addLayer({ ...drawn, id: 'plateau-edge', type: 'line', source: 'plateau', paint: { 'line-color': ARC.brass, 'line-width': 2, 'line-opacity': 0.45, 'line-blur': 1 } });
      map.addLayer({ ...drawn, id: 'contours', type: 'line', source: 'contours', paint: {
        'line-color': ARC.brass, 'line-opacity': ['case', ['get', 'major'], 0.22, 0.09],
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, ['case', ['get', 'major'], 1, 0.5], 17, ['case', ['get', 'major'], 2, 1]] } });
      // over the real city a district is a brass wash, not a slab: the streets underneath must stay readable
      map.addLayer({ id: 'district-fill', type: 'fill', source: 'districts', paint: real ? { 'fill-color': ARC.brass, 'fill-opacity': 0.14 } : { 'fill-color': '#132A44', 'fill-opacity': 0.9 } });
      map.addLayer({ ...drawn, id: 'plazas', type: 'fill', source: 'plazas', paint: { 'fill-color': '#1D3654', 'fill-opacity': 0.95 } });
      map.addLayer({ ...drawn, id: 'plazas-edge', type: 'line', source: 'plazas', paint: { 'line-color': ARC.brass, 'line-opacity': 0.5, 'line-width': 1 } });
      const roadW = (a: number, b: number) => ['interpolate', ['exponential', 1.6], ['zoom'], 12, a, 17, b] as unknown as number;
      // zoom must be the outermost expression: one interpolate, a match per stop
      const byRank = (w12: Record<string, number>, w17: Record<string, number>, dflt: [number, number]) => ['interpolate', ['exponential', 1.6], ['zoom'],
        12, ['match', ['get', 'rank'], ...Object.entries(w12).flat(), dflt[0]],
        17, ['match', ['get', 'rank'], ...Object.entries(w17).flat(), dflt[1]]] as unknown as number;
      map.addLayer({ id: 'roads-casing', type: 'line', source: 'roads', filter: ['!=', ['get', 'rank'], 'track'], layout: { ...drawn.layout, 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#060D16', 'line-width': byRank({ ring: 4, avenue: 3 }, { ring: 26, avenue: 20 }, [1.2, 9]) } });
      map.addLayer({ id: 'roads', type: 'line', source: 'roads', layout: { ...drawn.layout, 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['match', ['get', 'rank'], 'street', '#2A3E58', 'track', ARC.brassDim, ARC.brass],
          'line-opacity': ['match', ['get', 'rank'], 'track', 0.45, 'street', 0.9, 0.75],
          'line-width': byRank({ ring: 2, avenue: 1.5, track: 0.6 }, { ring: 16, avenue: 12, track: 3 }, [0.6, 5]),
          'line-dasharray': ['match', ['get', 'rank'], 'track', ['literal', [2, 2]], ['literal', [1, 0]]] as unknown as number[],
        } });
      map.addLayer({ id: 'walls', type: 'line', source: 'walls', layout: { 'line-join': 'round' }, paint: { 'line-color': ARC.brass, 'line-width': roadW(1.5, 6), 'line-opacity': 0.85 } });
      map.addLayer({ id: 'routes', type: 'line', source: 'routes', layout: { 'line-cap': 'round' }, paint: { 'line-color': ARC.brass, 'line-width': 1.6, 'line-opacity': 0.55, 'line-dasharray': [1, 2.5] } });
      map.addLayer({ id: 'glow', type: 'fill', source: 'glow', paint: { 'fill-color': ARC.red, 'fill-opacity': 0.28, 'fill-antialias': false } });
      map.addLayer({ ...drawn, id: 'fabric', type: 'fill-extrusion', source: 'fabric', paint: {
        'fill-extrusion-color': ['case', ['has', 'ruin'], '#1A2433', '#1B3048'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.95 } });
      map.addLayer({
        id: 'buildings', type: 'fill-extrusion', source: 'buildings',
        paint: {
          'fill-extrusion-color': ['case',
            ['get', 'smoke'], '#8A3A33',
            ['get', 'dormant'], '#2A384C',
            ['interpolate', ['linear'], ['get', 'risk'], 0, '#5C7391', 4, '#A6823F', 10, ARC.brass]],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-opacity': real ? 0.62 : 1, // over real buildings a repo is a beacon you can see through
          'fill-extrusion-vertical-gradient': true,
        },
      });
      map.addLayer({ ...drawn, id: 'windows', type: 'fill-extrusion', source: 'windows', paint: {
        'fill-extrusion-color': '#FFD98A', 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-opacity': 0.9 } });
      map.addLayer({ id: 'buildings-scaffold', type: 'line', source: 'buildings', filter: ['==', ['get', 'scaffold'], true], paint: { 'line-color': ARC.brass, 'line-width': 1.4, 'line-dasharray': [1, 1] } });
      try {
        map.setLight({ anchor: 'map', color: '#FFE8C2', intensity: real ? 0.3 : 0.45, position: [1.3, 210, 35] });
        map.setSky(skyFor(src));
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
      const key = real ? googleKey() : null;
      if (key) {
        g3d = attachGoogle3D(map, {
          key, beforeId: 'district-fill', groundAt: () => world.hq,
          onCredits: setCredits,
          // no real city after all: bring the drawn one back, so the map is never an empty field
          onError: (msg) => {
            setTileError(msg);
            for (const id of DRAWN) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible');
            map.setPaintProperty('district-fill', 'fill-color', '#132A44');
            map.setPaintProperty('district-fill', 'fill-opacity', 0.9);
            map.setPaintProperty('buildings', 'fill-extrusion-opacity', 1);
            try { map.setSky(skyFor('none')); } catch { /* no sky support */ }
            g3d?.remove(); g3d = null;
          },
        });
      }
      onMap?.(map);
      setReady(true);
    });
    return () => { setReady(false); g3d?.remove(); markers.current.forEach((m) => m.remove()); map.remove(); };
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
    map.fitBounds([[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]], { padding: map.getContainer().clientWidth < 720 ? 40 : { top: 140, bottom: 80, left: 300, right: 360 }, pitch: 50, bearing: -14, duration: 0, maxZoom: 15.5 });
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

  // DOM markers: jobs, fixers, district name cards, HQ. Text goes in through textContent only.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    markers.current.forEach((m) => m.remove());
    const out: Marker[] = [];
    const sel = selected?.kind === 'job' ? selected.id : null;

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
      b.className = `mk mk-job k-${j.kind} u-${j.urgency}${sel === j.id ? ' is-sel' : ''}`;
      b.innerHTML = markerSvg(j.kind, j.urgency);
      b.title = j.title;
      b.setAttribute('aria-label', j.title);
      b.addEventListener('click', (e) => { e.stopPropagation(); select({ kind: 'job', id: j.id }); });
      out.push(new Marker({ element: b, anchor: 'center' }).setLngLat(j.at).addTo(map));
    }
    markers.current = out;
  }, [world, jobs, ready, selected, select]);

  // Fly to a selection.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !selected) return;
    const at = selected.kind === 'job'
      ? world.jobs.find((j) => j.id === selected.id)?.at
      : world.buildings.find((b) => b.projectId === selected.id)?.at;
    if (at) map.easeTo({ center: at, zoom: Math.max(map.getZoom(), 15.4), duration: 700 });
  }, [selected, ready, world]);

  return (
    <>
      <div ref={el} className={real ? 'map is-real' : 'map'} />
      {real && !tileError && (
        // Google's terms: its logo and the data credits stay visible while its tiles are on screen
        <div className="g-credit" aria-label="Map data credits">
          <span className="g-logo">Google</span>
          {credits.length > 0 && <span className="g-data">{credits.join('; ')}</span>}
        </div>
      )}
      {real && tileError && <div className="g-error" role="status">{tileError} Showing the drawn city meanwhile.</div>}
    </>
  );
}
