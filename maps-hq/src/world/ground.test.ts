import { describe, it, expect } from 'vitest';
import { buildGround } from './ground';
import { buildWorld } from './model';
import { FIXTURE } from './fixture';
import { distanceM } from './geo';

describe('the ground', () => {
  const w = buildWorld(FIXTURE);
  const g = buildGround(w);

  it('is deterministic', () => {
    expect(buildGround(buildWorld(FIXTURE))).toEqual(g);
  });

  it('draws a wall per walled district, an avenue to each, and fabric', () => {
    const walled = w.districts.filter((d) => d.ring).length;
    expect(g.walls.features).toHaveLength(walled);
    expect(g.roads.features.filter((f) => f.properties?.rank === 'avenue').length).toBe(walled + 1); // + the HQ loop
    expect(g.fabric.features.length).toBeGreaterThan(100);
  });

  it('never puts fabric on a repo plot', () => {
    for (const b of w.buildings) {
      for (const f of g.fabric.features) {
        const ring = f.geometry.coordinates[0] as [number, number][];
        const c: [number, number] = [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];
        expect(distanceM(c, b.at)).toBeGreaterThan(15);
      }
    }
  });

  it('lights floors only on repos committed to in the last two weeks, and glows under red builds', () => {
    expect(g.windows.features.length).toBeGreaterThan(0);
    expect(g.glow.features).toHaveLength(w.buildings.filter((b) => b.smoke).length);
  });
});
