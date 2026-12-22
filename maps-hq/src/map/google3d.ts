/**
 * Google Photorealistic 3D Tiles under the work layers: the real city, every building as it stands.
 *
 * Drawn by deck.gl inside MapLibre's own GL context (interleaved), so the brass walls, routes and markers still
 * paint on top. Google's terms: these tiles are never mixed with another basemap (style.ts drops OpenFreeMap when
 * a key is set), the Google logo and the data credits stay on screen, and nothing is cached by us.
 *
 * Nothing here leaves this machine except the tile requests to tile.googleapis.com, which carry the key in a header.
 * Draco (Google's mesh compression) is decoded by a copy bundled with the map, never fetched from a CDN, so the page
 * keeps its strict script policy ('self' + 'wasm-unsafe-eval').
 */
import type { IControl, Map as MLMap } from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { Tile3DLayer } from '@deck.gl/geo-layers';
import { Tiles3DLoader } from '@loaders.gl/3d-tiles';
// Draco, bundled: the wrapper is vendored as an ES module, the wasm is emitted next to the map as an asset
import DracoDecoderModule from '../../vendor/draco/draco_wasm_wrapper.mjs';
import dracoWasmUrl from '../../vendor/draco/draco_decoder.wasm?url';
import { addCredits, explainError, rankCredits, GOOGLE_ROOT } from './google3d-core';

export { googleKey } from './google3d-core';

export type Google3D = { remove(): void };

type Opts = {
  key: string;
  /** a layer id of ours: the 3D city is drawn just below it, so the work layers paint on top */
  beforeId: string;
  /** where to measure the ground: the 3D mesh sits at ellipsoid height, the work layers at zero */
  groundAt: () => [number, number];
  onCredits(credits: string[]): void;
  onError(message: string): void;
};

export function attachGoogle3D(map: MLMap, o: Opts): Google3D {
  const counts = new Map<string, number>();
  let lift = 0; // metres the mesh is lowered so the real ground under HQ sits on the map's plane
  let measured = false;
  let settle: ReturnType<typeof setTimeout> | null = null;
  let failed = false;

  const fail = (err: unknown) => { if (!failed) { failed = true; o.onError(explainError(err)); } };
  // the layer swallows a refused root request without calling onError, so the fetch itself reports it
  const keyedFetch = async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('X-GOOG-API-KEY', o.key);
    const res = await fetch(url, { ...init, headers });
    if (!res.ok) fail(`${res.status}`);
    return res;
  };

  const layer = () => new Tile3DLayer({
    id: 'google-3d',
    beforeId: o.beforeId,
    data: GOOGLE_ROOT,
    loader: Tiles3DLoader,
    loadOptions: {
      fetch: keyedFetch, // the key rides in a header on every tile request, and a refusal is reported in words
      core: { worker: false }, // workers would be fetched from a CDN
      modules: { 'draco_wasm_wrapper.js': DracoDecoderModule, 'draco_decoder.wasm': dracoWasmUrl },
    },
    modelMatrix: lift ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -lift, 1] : undefined,
    operation: 'terrain+draw',
    pickable: !measured, // picking is only for the one ground measure
    onTileLoad: (tile: { content?: { gltf?: { asset?: { copyright?: unknown } } } }) => {
      if (addCredits(counts, tile.content?.gltf?.asset?.copyright)) o.onCredits(rankCredits(counts));
      if (!measured) { if (settle) clearTimeout(settle); settle = setTimeout(measure, 1200); }
    },
    onTileError: fail,
    onError: (err: unknown) => { fail(err); return true; },
  } as ConstructorParameters<typeof Tile3DLayer>[0]);

  // deck.gl 9.4 still reads map.transform (height, elevation), which MapLibre 6 no longer exposes. It only needs the
  // canvas height in CSS pixels and the terrain elevation (we use no terrain); near/far come from the render call.
  if ((map as unknown as { transform?: unknown }).transform === undefined) {
    Object.defineProperty(map, 'transform', { configurable: true, get: () => ({ height: map.getContainer().clientHeight, elevation: 0 }) });
  }
  const overlay = new MapboxOverlay({ interleaved: true, layers: [layer()] });
  map.addControl(overlay as unknown as IControl);

  // The mesh's heights are above the ellipsoid (sea level plus the geoid, often 100 m or more); the work layers are
  // drawn at zero. One 3D pick under HQ finds the real ground, and the whole mesh is lowered by that much.
  function measure() {
    if (measured) return;
    const [x, y] = (() => { const p = map.project(o.groundAt()); return [p.x, p.y]; })();
    const hit = overlay.pickObject({ x, y, radius: 4, unproject3D: true } as Parameters<MapboxOverlay['pickObject']>[0]) as { coordinate?: number[] } | null;
    const z = hit?.coordinate?.[2];
    if (typeof z !== 'number' || !Number.isFinite(z) || Math.abs(z) > 9000) return; // not loaded under HQ yet: the next tile tries again
    measured = true;
    lift = z;
    overlay.setProps({ layers: [layer()] });
  }

  return {
    remove() {
      if (settle) clearTimeout(settle);
      map.removeControl(overlay as unknown as IControl);
    },
  };
}
