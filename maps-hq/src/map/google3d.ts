/**
 * Google Photorealistic 3D Tiles under the work layers: the real city, every building as it stands.
 *
 * Drawn by deck.gl inside MapLibre's own GL context (interleaved), so the brass walls, routes and markers still
 * paint on top. Google's terms: these tiles are never mixed with another basemap (the google-3d
 * plug has an empty style), the Google logo and the data credits stay on screen, and nothing is cached by us.
 *
 * Nothing here leaves this machine except the tile requests to tile.googleapis.com, which carry the key in a header.
 * Draco (Google's mesh compression) is decoded by a copy bundled with the map, never fetched from a CDN, so the page
 * keeps its strict script policy ('self' + 'wasm-unsafe-eval').
 */
import type { IControl, Map as MLMap } from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { Tile3DLayer } from '@deck.gl/geo-layers';
import { Tiles3DLoader } from '@loaders.gl/3d-tiles';
import { Matrix4 } from '@math.gl/core';
// Draco, bundled: the wrapper is vendored as an ES module, the wasm is emitted next to the map as an asset
import DracoDecoderModule from '../../vendor/draco/draco_wasm_wrapper.mjs';
import dracoWasmUrl from '../../vendor/draco/draco_decoder.wasm?url';
import { addCredits, explainError, groundHeight, lowerBy, rankCredits, GOOGLE_ROOT, type TileContent } from './google3d-core';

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

type Tile = { lodMetricValue?: number; content?: TileContent & { gltf?: { asset?: { copyright?: unknown } } } };

const MAX_LEVELS = 4;

export function attachGoogle3D(map: MLMap, o: Opts): Google3D {
  const counts = new Map<string, number>();
  const at = o.groundAt();
  let lift = 0; // metres the city is lowered so the real street at HQ sits on the map's plane
  let round = 0;
  let best: { height: number; error: number } | null = null; // the finest tile that covers HQ so far
  let settle: ReturnType<typeof setTimeout> | null = null;
  let failed = false, removed = false;
  let root: string | null = null;

  const fail = (err: unknown) => { if (!failed && !removed) { failed = true; o.onError(explainError(err)); } };
  // the layer swallows a refused root request without calling onError, so the fetch itself reports it
  const keyedFetch = async (url: string, init?: RequestInit) => {
    const isRoot = url === GOOGLE_ROOT;
    // levelling reopens the tileset; the root request is the one Google bills, so this page asks for it once
    if (isRoot && root) {
      const again = new Response(root, { headers: { 'Content-Type': 'application/json' } });
      Object.defineProperty(again, 'url', { value: url }); // the loader tells a tileset from a tile by its address
      return again;
    }
    const headers = new Headers(init?.headers);
    headers.set('X-GOOG-API-KEY', o.key);
    const res = await fetch(url, { ...init, headers });
    if (!res.ok) fail(`${res.status}`);
    else if (isRoot) root = await res.clone().text();
    return res;
  };

  const layer = () => {
    const mine = lift;
    return new Tile3DLayer({
      id: `google-3d-${round}`,
      beforeId: o.beforeId,
      data: GOOGLE_ROOT,
      loader: Tiles3DLoader,
      loadOptions: {
        fetch: keyedFetch, // the key rides in a header on every tile request, and a refusal is reported in words
        core: { worker: false }, // workers would be fetched from a CDN
        modules: { 'draco_wasm_wrapper.js': DracoDecoderModule, 'draco_decoder.wasm': dracoWasmUrl },
        // on the tileset, not the layer: Tile3DLayer ignores a layer modelMatrix, and tiles are also chosen by their height
        tileset: { modelMatrix: new Matrix4(lowerBy(mine, at)) },
      },
      operation: 'terrain+draw',
      // tiles are only asked for when the view changes: a tileset that lands on a still map would stay empty
      onTilesetLoad: () => { if (!removed) map.setBearing(map.getBearing() + (round % 2 ? -0.01 : 0.01)); },
      onTileLoad: (tile: Tile) => {
        if (removed) return;
        if (addCredits(counts, tile.content?.gltf?.asset?.copyright)) o.onCredits(rankCredits(counts));
        const error = tile.lodMetricValue ?? Infinity;
        if (!tile.content || (best && error >= best.error)) return;
        const h = groundHeight(tile.content, at);
        if (h === null) return;
        best = { height: h + mine, error };
        settle ??= setTimeout(level, 800);
      },
      onTileError: fail,
      onError: (err: unknown) => { fail(err); return true; },
    } as unknown as ConstructorParameters<typeof Tile3DLayer>[0]);
  };

  // Google's heights are above the ellipsoid (Bordj Bou Arréridj is about 900 m up); the work layers are drawn at zero.
  // The first tile over HQ gives a rough level, finer ones correct it.
  function level() {
    settle = null;
    if (removed || !best || round >= MAX_LEVELS || Math.abs(best.height - lift) < 2) return;
    lift = best.height;
    round++;
    overlay.setProps({ layers: [layer()] });
  }

  // deck.gl 9.4 still reads map.transform (height, elevation), which MapLibre 6 no longer exposes. It only needs the
  // canvas height in CSS pixels and the terrain elevation (we use no terrain); near/far come from the render call.
  if ((map as unknown as { transform?: unknown }).transform === undefined) {
    Object.defineProperty(map, 'transform', { configurable: true, get: () => ({ height: map.getContainer().clientHeight, elevation: 0 }) });
  }
  const overlay = new MapboxOverlay({ interleaved: true, layers: [layer()] });
  map.addControl(overlay as unknown as IControl);

  return {
    remove() {
      removed = true;
      if (settle) clearTimeout(settle);
      map.removeControl(overlay as unknown as IControl);
    },
  };
}
