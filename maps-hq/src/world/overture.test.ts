import { describe, expect, it } from 'vitest';
import { latestRelease, mergeTiles, tilesIn, toFootprints } from './overture.mjs';

const sq = (x: number, w: number, id?: string, more = {}) => ({
  properties: { id, ...more },
  geometry: { type: 'Polygon', coordinates: [[[x, 36], [x + w, 36], [x + w, 36.0002], [x, 36.0002], [x, 36]]] },
});
const BOX = [4, 35.9, 4.1, 36.1];

describe('overture', () => {
  it('takes the newest release, whatever the order', () => {
    expect(latestRelease('<Prefix>tiles/</Prefix><Prefix>tiles/2026-12-16.0/</Prefix><Prefix>tiles/2026-11-18.0/</Prefix>')).toBe('2026-12-16.0');
    expect(latestRelease('<Error/>')).toBeNull();
  });
  it('a building cut by a tile edge is kept once, whole', () => {
    const r = mergeTiles([sq(4.01, 0.0001, 'a'), sq(4.01, 0.0003, 'a'), sq(4.02, 0.0001, 'b')], BOX);
    expect(r).toHaveLength(2);
    expect(r[0].geometry.coordinates[0][1][0]).toBeCloseTo(4.0103, 6);
  });
  it('drops what is outside the box or underground', () => {
    expect(mergeTiles([sq(4.2, 0.0001, 'a'), sq(4.01, 0.0001, 'b', { is_underground: true })], BOX)).toEqual([]);
  });
  it('covers the box with zoom-14 tiles', () => {
    expect(tilesIn([4.7605, 36.0735, 4.7606, 36.0736])).toHaveLength(1);
    expect(tilesIn([4.738, 36.055, 4.783, 36.092]).length).toBeGreaterThan(1);
  });
  it('known heights are kept, guesses are marked, multipolygons split', () => {
    const ring = [[4, 36], [4.0002, 36], [4.0002, 36.0002], [4, 36.0002], [4, 36]];
    const one = (properties: object) => toFootprints({ geometry: { type: 'Polygon', coordinates: [ring] }, properties })[0].properties;
    expect(one({ height: 12 })).toEqual({ h: 12, est: false });
    expect(one({ num_floors: 5 })).toEqual({ h: 16, est: false });
    const m = toFootprints({ geometry: { type: 'MultiPolygon', coordinates: [[ring], [ring]] }, properties: {} });
    expect(m.map((f) => f.properties.est)).toEqual([true, true]);
    expect(toFootprints({ geometry: { type: 'Point', coordinates: [4, 36] } })).toEqual([]);
  });
});
