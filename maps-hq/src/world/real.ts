/**
 * Real buildings. Overture footprints around HQ (data/world/buildings.geojson, see tools/world-buildings.mjs)
 * and the rule that seats each repo in one of them: the nearest free footprint to its plot. PURE.
 */
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import { distanceM, type Pt } from './geo';
import type { World } from './model';

export type Footprint = Feature<Polygon, { h: number; est: boolean }>;
export type Footprints = FeatureCollection<Polygon, { h: number; est: boolean }>;

const SEAT_WITHIN_M = 260;
const AREA_MIN = 180, AREA_MAX = 2500;

export function centroid(ring: Pt[]): Pt {
  let x = 0, y = 0;
  const n = ring.length - 1; // closed ring: the last point repeats the first
  for (let i = 0; i < n; i++) { x += ring[i][0]; y += ring[i][1]; }
  return [x / n, y / n];
}
export function areaM2(ring: Pt[]): number {
  const k = Math.cos((ring[0][1] * Math.PI) / 180) * 111320;
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = (ring[i][0] - ring[0][0]) * k, ay = (ring[i][1] - ring[0][1]) * 111320;
    const bx = (ring[i + 1][0] - ring[0][0]) * k, by = (ring[i + 1][1] - ring[0][1]) * 111320;
    s += ax * by - bx * ay;
  }
  return Math.abs(s) / 2;
}

/** Repos move into real buildings; the footprints they take leave the backdrop. Nothing near a plot: it stays as drawn. */
export function seatRepos(world: World, fp: Footprints): { world: World; backdrop: Footprints; seated: number } {
  const free = fp.features
    .map((f, i) => ({ i, ring: f.geometry.coordinates[0] as Pt[], h: f.properties.h }))
    .map((c) => ({ ...c, at: centroid(c.ring), area: areaM2(c.ring) }))
    .filter((c) => c.area >= AREA_MIN && c.area <= AREA_MAX);
  const taken = new Set<number>();
  const moved = new Map<string, { from: Pt; to: Pt }>();
  // by id, so the seating does not depend on the order of the scan
  const seats = new Map<string, (typeof free)[number]>();
  for (const b of [...world.buildings].sort((a, z) => (a.projectId < z.projectId ? -1 : 1))) {
    let best: (typeof free)[number] | null = null, bestD = SEAT_WITHIN_M;
    for (const c of free) {
      if (taken.has(c.i)) continue;
      const d = distanceM(b.at, c.at);
      if (d < bestD) { best = c; bestD = d; }
    }
    if (!best) continue;
    taken.add(best.i);
    seats.set(b.projectId, best);
    moved.set(b.projectId, { from: b.at, to: best.at });
  }
  const buildings = world.buildings.map((b) => {
    const s = seats.get(b.projectId);
    return s ? { ...b, ring: s.ring, at: s.at, height: Math.max(b.height, s.h) } : b;
  });
  const jobs = world.jobs.map((j) => {
    const m = j.projectId ? moved.get(j.projectId) : undefined;
    return m ? { ...j, at: [j.at[0] + m.to[0] - m.from[0], j.at[1] + m.to[1] - m.from[1]] as Pt } : j;
  });
  return {
    world: { ...world, buildings, jobs }, seated: seats.size,
    backdrop: { type: 'FeatureCollection', features: fp.features.filter((_, i) => !taken.has(i)) },
  };
}
