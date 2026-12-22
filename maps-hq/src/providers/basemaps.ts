/**
 * The basemap plugs: a provider's settings in, a MapLibre style out. To add one: a case here, and an entry in
 * dashboard/world-providers.js (which decides the key it needs and the hosts the page may talk to).
 */
import type { StyleSpecification } from 'maplibre-gl';
import { emptyStyle, openFreeMapStyle, protomapsStyle, rasterStyle } from '../map/style';
import { createGoogleSession, googleMaxZoom, googleTiles, type GoogleSession } from './google';
import type { BasemapId, Provider } from './types';

/** google3d: the photographed city, drawn by map/google3d.ts over an empty style (Google's terms: no other basemap under it). */
export type Basemap = { style: StyleSpecification; google?: GoogleSession; google3d?: { key: string } };

const PLUGS: Record<BasemapId, (p: Provider, hq: [number, number]) => Basemap | Promise<Basemap>> = {
  none: () => ({ style: emptyStyle() }),
  openfreemap: () => ({ style: openFreeMapStyle() }),
  'google-satellite': google,
  'google-hybrid': google,
  'google-roadmap': google,
  'google-3d': (p) => ({ style: emptyStyle(), google3d: { key: p.key! } }),
  maptiler: async (p) => ({ style: await fetchStyle(`https://api.maptiler.com/maps/${p.ground === 'real' ? 'hybrid' : 'streets'}-v4/style.json?key=${encodeURIComponent(p.key!)}`) }),
  protomaps: (p) => ({ style: protomapsStyle(`https://api.protomaps.com/tiles/v4.json?key=${encodeURIComponent(p.key!)}`) }),
  pmtiles: (p) => ({ style: protomapsStyle(`pmtiles://${p.url}`) }),
  custom: async (p) => ({ style: p.custom!.kind === 'style' ? await fetchStyle(p.custom!.url) : rasterStyle(p.custom!.url, { attribution: p.custom!.attribution }) }),
};
export const BASEMAP_IDS = Object.keys(PLUGS) as BasemapId[];

/** Fetched here, not by MapLibre: a refused key must end in a message, not in a map that never finishes loading. */
async function fetchStyle(url: string): Promise<StyleSpecification> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'the key was refused' : `the server answered ${r.status}`);
  return r.json();
}

async function google(p: Provider, hq: [number, number]): Promise<Basemap> {
  const session = await createGoogleSession(p.basemap, p.key!);
  const maxzoom = await googleMaxZoom(session, hq);
  return { google: session, style: rasterStyle(googleTiles(session), { tileSize: session.tileSize, maxzoom, dim: p.basemap !== 'google-roadmap' }) };
}

/** Never throws: a provider that is not ready or refuses gives the dark city, plus the reason to show. */
export async function resolveBasemap(p: Provider, hq: [number, number]): Promise<Basemap & { error: string | null }> {
  if (p.missing) return { style: emptyStyle(), error: p.missing };
  try {
    return { ...(await PLUGS[p.basemap](p, hq)), error: null };
  } catch (e) {
    return { style: emptyStyle(), error: `${p.label}: ${e instanceof Error ? e.message : 'no answer'}` };
  }
}
