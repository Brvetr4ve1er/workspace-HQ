/**
 * Real building footprints from Overture Maps (OpenStreetMap, Google Open Buildings, Microsoft; ODbL), no key.
 * Read straight from Overture's public PMTiles file, only the few tiles around one place. Shared by the map page
 * (live) and tools/world-buildings.mjs (a saved copy), so both give the same buildings.
 */
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

export const OVERTURE_HOST = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com';
const Z = 14;
const round = (x) => Math.round(x * 1e6) / 1e6;

function areaM2(ring) {
  const k = Math.cos((ring[0][1] * Math.PI) / 180) * 111320;
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) s += (ring[i][0] - ring[0][0]) * k * (ring[i + 1][1] - ring[0][1]) * 111320 - (ring[i + 1][0] - ring[0][0]) * k * (ring[i][1] - ring[0][1]) * 111320;
  return Math.abs(s) / 2;
}
// A sober guess for a town of low blocks; never presented as measured.
const guess = (m2) => (m2 < 50 ? 3.5 : m2 < 400 ? 7 : m2 < 1500 ? 10 : 8);

export function toFootprints(feature) {
  const g = feature?.geometry, p = feature?.properties ?? {};
  const rings = g?.type === 'Polygon' ? [g.coordinates?.[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map((c) => c?.[0]) : [];
  return rings.filter((r) => Array.isArray(r) && r.length >= 4).map((r) => {
    const known = Number(p.height) > 0 ? Number(p.height) : Number(p.num_floors) > 0 ? Number(p.num_floors) * 3.2 : null;
    return {
      type: 'Feature', properties: { h: round(known ?? guess(areaM2(r))), est: known === null },
      geometry: { type: 'Polygon', coordinates: [r.map(([x, y]) => [round(x), round(y)])] },
    };
  });
}

export function boxAround(lng, lat, km) {
  const dLat = km / 111.32, dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map(round);
}
/** [x, y] of every zoom-14 tile a box touches. */
export function tilesIn([w, s, e, n]) {
  const N = 2 ** Z, X = (lng) => Math.floor(((lng + 180) / 360) * N);
  const Y = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * N); };
  const out = [];
  for (let x = X(w); x <= X(e); x++) for (let y = Y(n); y <= Y(s); y++) out.push([x, y]);
  return out;
}
/** Overture keeps only its latest releases, so the name is looked up, never written down. */
export function latestRelease(xml) {
  return [...xml.matchAll(/<Prefix>tiles\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)].map((m) => m[1]).sort().at(-1) ?? null;
}

/** A building on a tile edge comes once per tile, cut: the biggest piece is the whole one. Only what is centred in the box. */
export function mergeTiles(features, [w, s, e, n]) {
  const best = new Map();
  let anon = 0;
  for (const f of features) {
    if (f.properties?.is_underground === true) continue;
    const parts = toFootprints(f);
    const ring = parts[0]?.geometry.coordinates[0];
    if (!ring) continue;
    const area = parts.reduce((a, p) => a + areaM2(p.geometry.coordinates[0]), 0);
    const x = ring.reduce((a, p) => a + p[0], 0) / ring.length, y = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    if (x < w || x > e || y < s || y > n) continue;
    const id = f.properties?.id ?? `?${anon++}`;
    if (!(best.get(id)?.area >= area)) best.set(id, { area, parts });
  }
  return [...best.values()].flatMap((b) => b.parts);
}

export async function fetchFootprints(lng, lat, km = 2) {
  const r = await fetch(`${OVERTURE_HOST}/?list-type=2&delimiter=/&prefix=tiles/`);
  const release = r.ok ? latestRelease(await r.text()) : null;
  if (!release) throw new Error(`Overture's release list did not answer (${r.status})`);
  const file = new PMTiles(`${OVERTURE_HOST}/tiles/${release}/buildings.pmtiles`);
  const box = boxAround(lng, lat, km);
  const tiles = await Promise.all(tilesIn(box).map(async ([x, y]) => {
    const t = await file.getZxy(Z, x, y);
    const layer = t && new VectorTile(new PbfReader(new Uint8Array(t.data))).layers.building;
    return layer ? Array.from({ length: layer.length }, (_, i) => layer.feature(i).toGeoJSON(x, y, Z)) : [];
  }));
  return { release, collection: { type: 'FeatureCollection', features: mergeTiles(tiles.flat(), box) } };
}
