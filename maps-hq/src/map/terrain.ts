/**
 * Real relief from the Terrain Tiles on AWS (open data, no key): shaded hills, the land in 3D and brass contour lines.
 * The contours are computed here from the same height tiles, so nothing else is fetched.
 */
import { addProtocol, type Map as MLMap } from 'maplibre-gl';
import mlcontour from 'maplibre-contour';
import { ARC } from './style';

const TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const CREDIT = 'Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Tilezen, SRTM, GMTED2010, ETOPO1, EU-DEM (Copernicus)</a>';
// the heights under Algeria were measured every 30 m: deeper tiles only repeat them
const MAXZOOM = 13;

let dem: InstanceType<typeof mlcontour.DemSource> | null = null;
function source() {
  if (!dem) {
    dem = new mlcontour.DemSource({ url: TILES, encoding: 'terrarium', maxzoom: MAXZOOM, worker: true });
    dem.setupMaplibre({ addProtocol } as unknown as Parameters<typeof dem.setupMaplibre>[0]);
  }
  return dem;
}

/** `before`: the first work layer. The relief goes under it, and under the basemap's roads when it has them. */
export function addTerrain(map: MLMap, before: string) {
  const d = source();
  const layers = map.getStyle().layers;
  const under = layers.find((l) => l.type === 'line' && /road|highway|transport/i.test(l.id))?.id ?? before;
  map.addSource('dem', { type: 'raster-dem', encoding: 'terrarium', tiles: [d.sharedDemProtocolUrl], maxzoom: MAXZOOM, tileSize: 256, attribution: CREDIT });
  // its own source: MapLibre asks for one apart from the hillshade's, and the shared cache still fetches a tile once
  map.addSource('dem-3d', { type: 'raster-dem', encoding: 'terrarium', tiles: [d.sharedDemProtocolUrl], maxzoom: MAXZOOM, tileSize: 256 });
  map.addSource('relief', {
    type: 'vector', maxzoom: 15,
    tiles: [d.contourProtocolUrl({ thresholds: { 10: [100, 500], 12: [50, 250], 13: [20, 100], 15: [10, 50] }, contourLayer: 'contours', elevationKey: 'ele', levelKey: 'level' })],
  });
  map.addLayer({ id: 'hillshade', type: 'hillshade', source: 'dem', paint: {
    'hillshade-shadow-color': '#03070C', 'hillshade-highlight-color': '#3C5878', 'hillshade-accent-color': '#0A1420', 'hillshade-exaggeration': 0.6 } }, under);
  map.addLayer({ id: 'relief-lines', type: 'line', source: 'relief', 'source-layer': 'contours', paint: {
    'line-color': ARC.brass, 'line-opacity': ['match', ['get', 'level'], 1, 0.6, 0.28], 'line-width': ['match', ['get', 'level'], 1, 1.3, 0.7] } }, under);
  if (map.getStyle().glyphs) {
    map.addLayer({ id: 'relief-labels', type: 'symbol', source: 'relief', 'source-layer': 'contours', filter: ['>', ['get', 'level'], 0], minzoom: 12,
      layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'], 'text-font': ['Noto Sans Regular'], 'text-size': 9 },
      paint: { 'text-color': ARC.brassDim, 'text-halo-color': ARC.void, 'text-halo-width': 1 } }, before);
  }
  map.setTerrain({ source: 'dem-3d', exaggeration: 1 });
}
