/**
 * Numidia cartography, Arcanum night: a dark navy land, brass roads, ice labels kept quiet so the work reads first.
 * Which provider is used is decided in src/providers. Two tile schemas are styled by hand: OpenMapTiles (OpenFreeMap, the default, no key) and Protomaps (own .pmtiles).
 * Cyan is reserved for the owner and Kuro, red for Fires and red Contracts, so neither appears in the basemap.
 */
import type { StyleSpecification, LayerSpecification } from 'maplibre-gl';
import { layers, namedFlavor, type Flavor } from '@protomaps/basemaps';

export const ARC = {
  void: '#0A1420', navy: '#0F1E30', plum: '#13283E', brass: '#E6B450', brassDim: '#8C6E35',
  cyan: '#34D0E8', red: '#FF5A4D', ice: '#EAF1F8', iceDim: '#7F93A8', jade: '#3FBF8F',
} as const;

const OMT_ATTR = '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

// Latin name first, the local one (Arabic, Tamazight) under it when it differs
const NAME = ['coalesce', ['get', 'name:latin'], ['get', 'name']] as const;
const NAMES = ['case', ['all', ['has', 'name:latin'], ['has', 'name:ar'], ['!=', ['get', 'name:latin'], ['get', 'name:ar']]],
  ['concat', ['get', 'name:latin'], '\n', ['get', 'name:ar']], NAME] as unknown as string;

function omtLayers(): LayerSpecification[] {
  const s = 'omt';
  const road = (id: string, classes: string[], color: string, w: [number, number, number, number], opacity = 1): LayerSpecification => ({
    id, type: 'line', source: s, 'source-layer': 'transportation',
    filter: ['in', ['get', 'class'], ['literal', classes]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-opacity': opacity, 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], w[0], w[1], w[2], w[3]] },
  });
  return [
    { id: 'bg', type: 'background', paint: { 'background-color': ARC.void } },
    { id: 'landcover', type: 'fill', source: s, 'source-layer': 'landcover', paint: { 'fill-color': ARC.navy, 'fill-opacity': 0.6 } },
    { id: 'park', type: 'fill', source: s, 'source-layer': 'park', paint: { 'fill-color': ARC.plum, 'fill-opacity': 0.7 } },
    { id: 'landuse', type: 'fill', source: s, 'source-layer': 'landuse', paint: { 'fill-color': ARC.navy, 'fill-opacity': 0.5 } },
    { id: 'water', type: 'fill', source: s, 'source-layer': 'water', paint: { 'fill-color': '#06101A' } },
    { id: 'waterway', type: 'line', source: s, 'source-layer': 'waterway', paint: { 'line-color': '#0B1B2B', 'line-width': 1.2 } },
    { id: 'boundary', type: 'line', source: s, 'source-layer': 'boundary', filter: ['<=', ['get', 'admin_level'], 4], paint: { 'line-color': ARC.brassDim, 'line-opacity': 0.35, 'line-dasharray': [2, 3] } },
    road('road-minor', ['minor', 'service', 'track', 'path'], ARC.brassDim, [13, 0.3, 18, 6], 0.35),
    road('road-secondary', ['secondary', 'tertiary'], ARC.brassDim, [10, 0.4, 18, 10], 0.6),
    road('road-primary', ['primary', 'trunk'], ARC.brass, [7, 0.5, 18, 14], 0.45),
    road('road-motorway', ['motorway'], ARC.brass, [5, 0.6, 18, 18], 0.65),
    { id: 'rail', type: 'line', source: s, 'source-layer': 'transportation', filter: ['==', ['get', 'class'], 'rail'], paint: { 'line-color': ARC.iceDim, 'line-opacity': 0.3, 'line-width': 1, 'line-dasharray': [3, 3] } },
    {
      id: 'buildings-real', type: 'fill-extrusion', source: s, 'source-layer': 'building', minzoom: 14,
      paint: {
        'fill-extrusion-color': ARC.plum, 'fill-extrusion-opacity': 0.55,
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      },
    },
    {
      id: 'street-label', type: 'symbol', source: s, 'source-layer': 'transportation_name', minzoom: 14.5,
      layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', NAME, ['get', 'ref']] as unknown as string, 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 9, 18, 13] },
      paint: { 'text-color': '#B9A06A', 'text-halo-color': ARC.void, 'text-halo-width': 1.3 },
    },
    {
      // real shops, schools, mosques: the important ones first, the rest as you come closer
      id: 'poi-label', type: 'symbol', source: s, 'source-layer': 'poi', minzoom: 14.5,
      filter: ['all', ['has', 'name'], ['<=', ['get', 'rank'], ['step', ['zoom'], 8, 15.5, 25, 16.5, 80, 17.5, 1000]]],
      layout: { 'text-field': NAMES, 'text-font': ['Noto Sans Regular'], 'text-size': 10, 'text-max-width': 9, 'text-padding': 6, 'symbol-sort-key': ['get', 'rank'] },
      paint: { 'text-color': '#8FA6BE', 'text-halo-color': ARC.void, 'text-halo-width': 1.2 },
    },
    {
      id: 'peak-label', type: 'symbol', source: s, 'source-layer': 'mountain_peak', minzoom: 10, filter: ['has', 'name'],
      layout: { 'text-field': ['concat', '▲ ', NAME, ['case', ['has', 'ele'], ['concat', '\n', ['to-string', ['get', 'ele']], ' m'], '']] as unknown as string, 'text-font': ['Noto Sans Regular'], 'text-size': 10 },
      paint: { 'text-color': ARC.brassDim, 'text-halo-color': ARC.void, 'text-halo-width': 1.2 },
    },
    {
      id: 'place-label', type: 'symbol', source: s, 'source-layer': 'place', filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'suburb', 'neighbourhood']]],
      layout: { 'text-field': NAMES, 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 14, 13], 'text-letter-spacing': 0.15, 'text-transform': 'uppercase' },
      paint: { 'text-color': ARC.iceDim, 'text-halo-color': ARC.void, 'text-halo-width': 1.4, 'text-opacity': 0.75 },
    },
  ];
}

function arcanumFlavor(): Flavor {
  return {
    ...namedFlavor('dark'),
    background: ARC.void, earth: ARC.void, water: '#06101A', buildings: ARC.plum,
    park_a: ARC.plum, park_b: ARC.plum, wood_a: ARC.navy, wood_b: ARC.navy, scrub_a: ARC.navy, scrub_b: ARC.navy,
    sand: '#16233A', beach: '#16233A', industrial: ARC.navy, school: ARC.navy, hospital: ARC.navy, pedestrian: ARC.navy,
    highway: ARC.brass, major: ARC.brass, link: ARC.brassDim, minor_a: ARC.brassDim, minor_b: ARC.brassDim, other: ARC.brassDim,
    highway_casing_early: ARC.void, highway_casing_late: ARC.void, major_casing_early: ARC.void, major_casing_late: ARC.void,
    railway: ARC.iceDim, boundaries: ARC.brassDim,
    city_label: ARC.iceDim, city_label_halo: ARC.void, subplace_label: ARC.iceDim, subplace_label_halo: ARC.void,
    roads_label_minor: ARC.iceDim, roads_label_minor_halo: ARC.void, roads_label_major: ARC.iceDim, roads_label_major_halo: ARC.void,
    ocean_label: ARC.iceDim, state_label: ARC.iceDim, state_label_halo: ARC.void, country_label: ARC.iceDim,
  };
}

export function protomapsStyle(url: string): StyleSpecification {
  return {
    version: 8,
    glyphs: 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
    sources: { protomaps: { type: 'vector', url, attribution: '<a href="https://protomaps.com">Protomaps</a> © <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>' } },
    layers: layers('protomaps', arcanumFlavor(), { lang: 'en' }) as LayerSpecification[],
  };
}

const bg = (): LayerSpecification => ({ id: 'bg', type: 'background', paint: { 'background-color': ARC.void } });

/** The sky behind the 3D city: day blue for Google's photographs, Arcanum night for everything else. */
export function skyFor(day: boolean) {
  return day
    ? { 'sky-color': '#9EC3E6', 'horizon-color': '#DCE8F2', 'fog-color': '#DCE8F2', 'sky-horizon-blend': 0.5, 'horizon-fog-blend': 0.5, 'fog-ground-blend': 0.9 }
    : { 'sky-color': '#0A1420', 'horizon-color': '#1B2E48', 'fog-color': '#0A1420', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85 };
}

export function emptyStyle(): StyleSpecification {
  return { version: 8, sources: {}, layers: [bg()] };
}

export function openFreeMapStyle(): StyleSpecification {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: OMT_ATTR } },
    layers: omtLayers(),
  };
}

/** Picture tiles. `dim` takes a little light and colour out of satellite images so the markers read first. */
export function rasterStyle(tiles: string, o: { attribution?: string; tileSize?: number; dim?: boolean; maxzoom?: number } = {}): StyleSpecification {
  return {
    version: 8,
    sources: { raster: { type: 'raster', tiles: [tiles], tileSize: o.tileSize ?? 256, maxzoom: o.maxzoom ?? 20, attribution: o.attribution ?? '' } },
    layers: [bg(), { id: 'raster', type: 'raster', source: 'raster', paint: o.dim ? { 'raster-brightness-max': 0.8, 'raster-saturation': -0.2 } : {} }],
  };
}
