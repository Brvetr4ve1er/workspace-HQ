import { describe, it, expect } from 'vitest';
import { addCredits, groundHeight, lowerBy, rankCredits, explainError } from './google3d-core';

describe('Google 3D tiles', () => {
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

  // a 400 m square street at 5 m with a 60 m wide roof at 45 m over the place itself, y up like Google's meshes
  const quad = (w: number, y: number) => [-w, y, -w, w, y, -w, w, y, w, -w, y, w];
  const mesh = { primitives: [{ attributes: { POSITION: { value: new Float32Array([...quad(200, 5), ...quad(30, 45)]) } }, indices: { value: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7] } }] };
  const Y_UP = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
  const tile = { gltf: { scene: 0, scenes: [{ nodes: [{ translation: [0, 2, 0], children: [{ mesh }] }] }] }, modelMatrix: Y_UP, cartographicOrigin: [4.76, 36.07, 900] };

  it('reads the street, not the roof over HQ, and says nothing about a place the tile does not cover', () => {
    expect(groundHeight(tile, [4.76, 36.07])).toBeCloseTo(907, 1);
    expect(groundHeight(tile, [4.80, 36.07])).toBeNull();
    expect(groundHeight({}, [4.76, 36.07])).toBeNull();
  });

  it('lowers the city straight down', () => {
    const m = lowerBy(900, [4.76, 36.07]);
    expect(Math.hypot(m[12], m[13], m[14])).toBeCloseTo(900, 6);
    expect(m[14]).toBeCloseTo(-900 * Math.sin((36.07 * Math.PI) / 180), 6);
  });
});
