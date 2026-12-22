import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveBasemap } from './basemaps';
import { createGoogleSession, googleMaxZoom, googleTiles, sessionBody } from './google';
import { providerFromEnv } from './load';
import type { Provider } from './types';

const HQ: [number, number] = [4.76, 36.07];
const goog: Provider = { basemap: 'google-hybrid', label: 'Google', ground: 'real', missing: null, key: 'k-1' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
afterEach(() => vi.unstubAllGlobals());

describe('google', () => {
  it('opens a session, then asks for tiles with it, no deeper than the pictures go', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      calls.push(u);
      return u.includes('createSession') ? json({ session: 's/1', tileWidth: 256 }) : json({ maxZoomRects: [{ maxZoom: 17 }, { maxZoom: 18 }] });
    });
    const r = await resolveBasemap(goog, HQ);
    expect(r.error).toBeNull();
    const src = r.style.sources.raster as { tiles: string[]; maxzoom: number };
    expect(src.tiles[0]).toBe('https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=s%2F1&key=k-1');
    expect(src.maxzoom).toBe(18);
    expect(calls).toHaveLength(2);
  });
  it('labels come only with hybrid', () => {
    expect(sessionBody('google-hybrid')).toMatchObject({ mapType: 'satellite', layerTypes: ['layerRoadmap'] });
    expect(sessionBody('google-satellite')).not.toHaveProperty('layerTypes');
    expect(sessionBody('google-roadmap')).toMatchObject({ mapType: 'roadmap' });
  });
  it("a refused key gives Google's own words and an empty map, never a throw", async () => {
    vi.stubGlobal('fetch', async () => json({ error: { message: 'API key not valid.' } }, 400));
    const r = await resolveBasemap(goog, HQ);
    expect(r.error).toContain('API key not valid.');
    expect(r.google).toBeUndefined();
    expect(Object.keys(r.style.sources)).toEqual([]);
  });
  it('falls back to zoom 19 when Google does not say', async () => {
    const s = await createGoogleSession('google-satellite', 'k', async () => json({ session: 's' }));
    expect(s.tileSize).toBe(256);
    expect(await googleMaxZoom(s, HQ, async () => json({}, 500))).toBe(19);
    expect(googleTiles(s)).toContain('session=s&key=k');
  });
});

describe('google 3D', () => {
  it('stands alone: no other basemap under it, the key only for its own layer', async () => {
    const r = await resolveBasemap({ ...goog, basemap: 'google-3d' }, HQ);
    expect(r).toMatchObject({ error: null, google3d: { key: 'k-1' } });
    expect(Object.keys(r.style.sources)).toEqual([]);
  });
});

describe('the other plugs', () => {
  it('a provider that is not ready asks nobody', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect((await resolveBasemap({ ...goog, key: undefined, missing: 'needs a key' }, HQ)).error).toBe('needs a key');
    expect(f).not.toHaveBeenCalled();
  });
  it('a refused style key ends in a message', async () => {
    vi.stubGlobal('fetch', async () => json({}, 403));
    expect((await resolveBasemap({ basemap: 'maptiler', label: 'MapTiler', ground: 'real', missing: null, key: 'k' }, HQ)).error).toBe('MapTiler: the key was refused');
  });
  it('dev env', () => {
    expect(providerFromEnv({}).basemap).toBe('openfreemap');
    expect(providerFromEnv({ VITE_BASEMAP: 'google-hybrid' }).missing).toMatch(/VITE_BASEMAP_KEY/);
    expect(providerFromEnv({ VITE_BASEMAP: 'google-hybrid', VITE_BASEMAP_KEY: 'k' })).toMatchObject({ key: 'k', ground: 'real', missing: null });
  });
});
