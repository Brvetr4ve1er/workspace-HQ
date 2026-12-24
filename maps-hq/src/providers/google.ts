/**
 * Google Map Tiles API, 2D tiles. A session is opened once per page load, tiles then carry session + key.
 * Google's rules: show "Google Maps" and the copyright line for the view (GoogleCredit), cache only as its headers say
 * (the browser does that; nothing here stores a tile), never trace data off the tiles.
 */
import type { BasemapId } from './types';

const API = 'https://tile.googleapis.com';
export type GoogleSession = { session: string; key: string; tileSize: number };

export function sessionBody(id: BasemapId): Record<string, unknown> {
  const base = { language: 'en-US', region: 'US' };
  if (id === 'google-roadmap') return { ...base, mapType: 'roadmap', styles: ARCANUM_ROADS };
  return { ...base, mapType: 'satellite', ...(id === 'google-hybrid' ? { layerTypes: ['layerRoadmap'] } : {}) };
}

// The same night palette as the other basemaps, in Google's own style language.
const ARCANUM_ROADS = [
  { elementType: 'geometry', stylers: [{ color: '#0a1420' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7f93a8' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0a1420' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'landscape', elementType: 'geometry', stylers: [{ color: '#0f1e30' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#13283e' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#3a3a33' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#8c6e35' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#b8904a' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#06101a' }] },
];

export async function createGoogleSession(id: BasemapId, key: string, f: typeof fetch = fetch): Promise<GoogleSession> {
  const r = await f(`${API}/v1/createSession?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sessionBody(id)),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok || typeof body?.session !== 'string') throw new Error(body?.error?.message ?? `the server answered ${r.status}`);
  return { session: body.session, key, tileSize: Number(body.tileWidth) || 256 };
}

export function googleTiles(s: GoogleSession): string {
  return `${API}/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(s.session)}&key=${encodeURIComponent(s.key)}`;
}

/** How deep Google's pictures go at one place. Past it the last level is stretched instead of asking for tiles that do not exist. */
export async function googleMaxZoom(s: GoogleSession, at: [number, number], f: typeof fetch = fetch): Promise<number> {
  const d = 0.001;
  const q = new URLSearchParams({ session: s.session, key: s.key, zoom: '22', north: String(at[1] + d), south: String(at[1] - d), east: String(at[0] + d), west: String(at[0] - d) });
  try {
    const r = await f(`${API}/tile/v1/viewport?${q}`);
    const body = r.ok ? await r.json() : null;
    const zooms = (Array.isArray(body?.maxZoomRects) ? body.maxZoomRects : []).map((x: { maxZoom?: unknown }) => Number(x.maxZoom)).filter((z: number) => z >= 1 && z <= 22);
    return zooms.length ? Math.max(...zooms) : 19;
  } catch { return 19; }
}

export type View = { zoom: number; north: number; south: number; east: number; west: number };

/** The copyright line Google asks to show for what is on screen. */
export async function googleCopyright(s: GoogleSession, v: View, f: typeof fetch = fetch): Promise<string | null> {
  const q = new URLSearchParams({
    session: s.session, key: s.key, zoom: String(Math.max(0, Math.min(22, Math.round(v.zoom)))),
    north: v.north.toFixed(5), south: v.south.toFixed(5), east: v.east.toFixed(5), west: v.west.toFixed(5),
  });
  try {
    const r = await f(`${API}/tile/v1/viewport?${q}`);
    const body = r.ok ? await r.json() : null;
    return typeof body?.copyright === 'string' ? body.copyright : null;
  } catch { return null; }
}
