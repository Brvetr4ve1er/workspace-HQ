import { describe, expect, it } from 'vitest';
import { FIXTURE } from './fixture';
import { buildGround } from './ground';
import { chamferedRect, distanceM, offset, type Pt } from './geo';
import { buildWorld } from './model';
import { areaM2, seatRepos, type Footprints } from './real';

const world = buildWorld(FIXTURE);
const fp = (at: Pt[], size = 20): Footprints => ({
  type: 'FeatureCollection',
  features: at.map((c) => ({ type: 'Feature', properties: { h: 9, est: true }, geometry: { type: 'Polygon', coordinates: [chamferedRect(c, size, size)] } })),
});

describe('repos in real buildings', () => {
  it('takes the nearest free footprint, once each, and leaves the rest as backdrop', () => {
    const near = world.buildings.map((b) => offset(b.at, 30, 0));
    const r = seatRepos(world, fp([...near, offset(world.hq, 5000, 0)]));
    expect(r.seated).toBe(world.buildings.length);
    expect(r.backdrop.features).toHaveLength(1);
    expect(new Set(r.world.buildings.map((b) => b.at.join())).size).toBe(world.buildings.length);
    for (const b of r.world.buildings) expect(areaM2(b.ring)).toBeCloseTo(400, -1);
  });
  it('jobs move with their building', () => {
    const r = seatRepos(world, fp(world.buildings.map((b) => offset(b.at, 30, 0))));
    for (const j of world.jobs.filter((x) => x.projectId)) {
      const was = world.buildings.find((b) => b.projectId === j.projectId), now = r.world.buildings.find((b) => b.projectId === j.projectId);
      if (!was || !now) continue;
      expect(distanceM(now.at, r.world.jobs.find((x) => x.id === j.id)!.at)).toBeCloseTo(distanceM(was.at, j.at), 0);
    }
  });
  it('sheds, halls and far buildings are not taken', () => {
    const b = world.buildings[0];
    expect(seatRepos(world, fp([offset(b.at, 10, 0)], 5)).seated).toBe(0);
    expect(seatRepos(world, fp([offset(b.at, 10, 0)], 80)).seated).toBe(0);
    expect(seatRepos(world, fp([offset(world.hq, 9000, 0)])).seated).toBe(0);
  });
  it('the same whatever order the scan lists repos in', () => {
    const f = fp(world.buildings.map((b) => offset(b.at, 25, 10)));
    const flip = seatRepos({ ...world, buildings: [...world.buildings].reverse() }, f).world.buildings;
    for (const b of seatRepos(world, f).world.buildings) expect(flip.find((x) => x.projectId === b.projectId)!.at).toEqual(b.at);
  });
  it('lit floors follow the real footprint', () => {
    expect(() => buildGround(seatRepos(world, fp(world.buildings.map((b) => offset(b.at, 30, 0)))).world)).not.toThrow();
  });
});
