import { describe, it, expect } from 'vitest';
import { googleKey, addCredits, rankCredits, explainError } from './google3d-core';
import { pickBasemap, basemapStyle } from './style';

const KEY = 'AIzaSyExample_Key-For-Tests0123456789';

describe('Google 3D tiles', () => {
  it('takes a key only when it looks like one', () => {
    expect(googleKey({ VITE_GOOGLE_MAPS_KEY: ` ${KEY} ` })).toBe(KEY);
    for (const bad of [undefined, '', 'short', 'has space in it 0123456789', 'x'.repeat(90), 'AIza"injected"\nheader0000000']) {
      expect(googleKey({ VITE_GOOGLE_MAPS_KEY: bad })).toBeNull();
    }
  });

  it('a key makes Google the only basemap; "none" still means none', () => {
    expect(pickBasemap({ VITE_GOOGLE_MAPS_KEY: KEY, VITE_PMTILES_URL: '/x.pmtiles' })).toBe('google3d');
    expect(pickBasemap({ VITE_GOOGLE_MAPS_KEY: KEY, VITE_BASEMAP: 'none' })).toBe('none');
    expect(pickBasemap({ VITE_GOOGLE_MAPS_KEY: 'nope' })).toBe('openfreemap');
    // terms: never mixed with another map, so no OpenFreeMap source under the 3D city
    expect(Object.keys(basemapStyle({ VITE_GOOGLE_MAPS_KEY: KEY }).sources)).toEqual([]);
  });

  it('counts credits per tile and ranks the most frequent first', () => {
    const c = new Map<string, number>();
    expect(addCredits(c, 'Google; Airbus')).toBe(true);
    expect(addCredits(c, 'Google')).toBe(false);
    expect(addCredits(c, 'Landsat / Copernicus;  ;Google')).toBe(true);
    expect(addCredits(c, undefined)).toBe(false);
    expect(rankCredits(c)).toEqual(['Google', 'Airbus', 'Landsat / Copernicus']);
  });

  it('says what to fix in words', () => {
    expect(explainError(new Error('Failed to fetch: 403 Forbidden'))).toMatch(/Map Tiles API/);
    expect(explainError('429')).toMatch(/quota/);
    expect(explainError(null)).toMatch(/could not load/);
  });
});
