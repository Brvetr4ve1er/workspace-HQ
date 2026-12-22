/** Which provider the map uses: the bridge says so when live, maps-hq/.env.local in dev. */
import type { Source } from '../world/source';
import type { BasemapId, Ground, Provider } from './types';
import { BASEMAP_IDS } from './basemaps';

const FALLBACK: Provider = { basemap: 'openfreemap', label: 'OpenFreeMap', ground: 'real', missing: null, live: true, terrain: true };

/** Dev only: VITE_BASEMAP, VITE_BASEMAP_KEY, VITE_BASEMAP_URL, VITE_BASEMAP_KIND, VITE_GROUND. */
export function providerFromEnv(e: Record<string, string | undefined>): Provider {
  const id = e.VITE_BASEMAP as BasemapId | undefined;
  if (!id || !BASEMAP_IDS.includes(id)) return FALLBACK;
  const real: Ground = id === 'none' || id === 'custom' ? 'city' : 'real';
  const p: Provider = { basemap: id, label: id, ground: e.VITE_GROUND === 'real' || e.VITE_GROUND === 'city' ? e.VITE_GROUND : real, missing: null };
  if (id.startsWith('google-') || id === 'maptiler' || id === 'protomaps') {
    if (e.VITE_BASEMAP_KEY) p.key = e.VITE_BASEMAP_KEY; else p.missing = `${id} needs VITE_BASEMAP_KEY`;
  }
  if (id === 'pmtiles') { if (e.VITE_BASEMAP_URL) p.url = e.VITE_BASEMAP_URL; else p.missing = 'pmtiles needs VITE_BASEMAP_URL'; }
  if (id === 'custom') {
    if (e.VITE_BASEMAP_URL) p.custom = { kind: e.VITE_BASEMAP_KIND === 'raster' ? 'raster' : 'style', url: e.VITE_BASEMAP_URL, attribution: '' };
    else p.missing = 'custom needs VITE_BASEMAP_URL';
  }
  p.live = p.ground === 'real' && id !== 'none' && !p.missing;
  p.terrain = p.live && !id.startsWith('google-') && id !== 'custom';
  return p;
}

export async function loadProvider(src: Source): Promise<{ provider: Provider; error: string | null }> {
  if (src.mode === 'demo') return { provider: providerFromEnv(import.meta.env as Record<string, string | undefined>), error: null };
  try {
    const r = await fetch('/world/providers', { headers: { 'X-HQ-World': src.key ?? '' }, cache: 'no-store' });
    const body = await r.json();
    if (r.ok && body?.ok && BASEMAP_IDS.includes(body.provider?.basemap)) return { provider: body.provider, error: body.error ?? null };
    return { provider: { basemap: 'none', label: 'No basemap', ground: 'city', missing: null }, error: body?.error ?? `The app answered ${r.status}` };
  } catch {
    return { provider: { basemap: 'none', label: 'No basemap', ground: 'city', missing: null }, error: 'WorkspaceHQ is not running.' };
  }
}
