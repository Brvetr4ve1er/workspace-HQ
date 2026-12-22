/**
 * The ground of the city, drawn by us so the map is a place even with no tiles at all:
 * a plateau, contour lines, a ring road and avenues to HQ, district walls with gates, street grids,
 * plazas, and low "city fabric" blocks filling every empty plot. PURE and deterministic (hash-seeded).
 * None of it is data: fabric never stands for a repo and is never clickable.
 */
import type { Feature, FeatureCollection, LineString, Polygon } from 'geojson';
import { chamferedRect, hash, offset, polar, type Pt } from './geo';
import { DISTRICT_RING_M, OUTSKIRTS_RING_M, PLOT_M, type World } from './model';

export type Ground = {
  plateau: FeatureCollection<Polygon>;
  contours: FeatureCollection<LineString>;
  roads: FeatureCollection<LineString>;     // props.rank: 'ring' | 'avenue' | 'street' | 'track'
  walls: FeatureCollection<LineString>;
  plazas: FeatureCollection<Polygon>;
  fabric: FeatureCollection<Polygon>;       // props.h (m)
  windows: FeatureCollection<Polygon>;      // lit floor bands on repos with recent commits: props.base, props.top
  glow: FeatureCollection<Polygon>;         // a halo under every repo on fire (red build)
};

const fc = <G extends Polygon | LineString>(features: Feature<G>[]): FeatureCollection<G> => ({ type: 'FeatureCollection', features });
const line = (coords: Pt[], props: Record<string, unknown> = {}): Feature<LineString> => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
const poly = (ring: Pt[], props: Record<string, unknown> = {}): Feature<Polygon> => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [ring] } });

/** A deterministic 0..1 from a string. */
const rnd = (s: string) => (hash(s) % 10007) / 10007;

/** A wobbly closed loop around c: radius r, wobble amplitude a, seed s. */
function loop(c: Pt, r: number, a: number, s: string, n = 96): Pt[] {
  const k1 = 2 + (hash(s) % 3), k2 = 5 + (hash(s + 'b') % 4), p1 = rnd(s) * 6.28, p2 = rnd(s + 'p') * 6.28;
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2;
    const rr = r + a * (0.65 * Math.sin(k1 * t + p1) + 0.35 * Math.sin(k2 * t + p2));
    pts.push(polar(c, rr, (t * 180) / Math.PI));
  }
  pts[pts.length - 1] = pts[0];
  return pts;
}

/** A gently bent road from a to b (one control point off the straight line). */
function bent(a: Pt, b: Pt, bend: number, n = 16): Pt[] {
  const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const ctrl: Pt = [mid[0] - dy * bend, mid[1] + dx * bend];
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([u * u * a[0] + 2 * u * t * ctrl[0] + t * t * b[0], u * u * a[1] + 2 * u * t * ctrl[1] + t * t * b[1]]);
  }
  return pts;
}

export function buildGround(w: World): Ground {
  const hq = w.hq;
  const reach = OUTSKIRTS_RING_M + 450;
  const contours: Feature<LineString>[] = [];
  for (let r = 260, i = 0; r <= reach + 300; r += 160, i++) {
    contours.push(line(loop(hq, r, 18 + r * 0.06, `c${i}`), { major: i % 4 === 0 }));
  }

  const roads: Feature<LineString>[] = [];
  roads.push(line(loop(hq, DISTRICT_RING_M, 22, 'ring'), { rank: 'ring' }));
  roads.push(line(loop(hq, OUTSKIRTS_RING_M - 40, 60, 'outer'), { rank: 'track' }));
  roads.push(line(loop(hq, 150, 0, 'hq', 48), { rank: 'avenue' }));

  const walls: Feature<LineString>[] = [];
  const plazas: Feature<Polygon>[] = [poly(chamferedRect(hq, 210, 210, 60), { kind: 'hq' })];
  const fabric: Feature<Polygon>[] = [];
  const occupied = new Set(w.buildings.map((b) => b.at.join(',')));

  // HQ compound: a ring of low blocks around the plaza
  for (let k = 0; k < 16; k++) {
    const at = polar(hq, 175 + rnd(`hqf${k}`) * 30, k * 22.5 + 11);
    fabric.push(poly(chamferedRect(at, 26 + rnd(`hw${k}`) * 14, 22 + rnd(`hd${k}`) * 12, 3), { h: 8 + rnd(`hh${k}`) * 10 }));
  }

  for (const d of w.districts) {
    if (d.kind === 'outskirts') {
      for (const b of w.buildings.filter((x) => x.districtId === d.id)) {
        roads.push(line(bent(polar(hq, OUTSKIRTS_RING_M - 40, bearing(hq, b.at)), b.at, 0.15), { rank: 'track' }));
        for (let k = 0; k < 4; k++) {
          const at = polar(b.at, 45 + rnd(`${b.projectId}r${k}`) * 40, rnd(`${b.projectId}a${k}`) * 360);
          fabric.push(poly(chamferedRect(at, 12 + rnd(`${b.projectId}w${k}`) * 10, 10 + rnd(`${b.projectId}d${k}`) * 8, 0), { h: 2 + rnd(`${b.projectId}h${k}`) * 4, ruin: true }));
        }
      }
      continue;
    }
    if (!d.ring) continue;
    const half = d.sizeM / 2;
    roads.push(line(bent(polar(hq, 150, bearing(hq, d.center)), d.center, (rnd(d.id) - 0.5) * 0.35), { rank: 'avenue' }));
    // wall: the district outline
    walls.push(line(d.ring, { id: d.id }));
    plazas.push(poly(chamferedRect(d.center, PLOT_M * 0.9, PLOT_M * 0.9, 12), { kind: 'district' }));
    // streets between plot columns and rows
    const n = d.side;
    for (let i = 0; i <= n; i++) {
      const o = (i - n / 2) * PLOT_M;
      roads.push(line([offset(d.center, o, -half + 8), offset(d.center, o, half - 8)], { rank: 'street' }));
      roads.push(line([offset(d.center, -half + 8, o), offset(d.center, half - 8, o)], { rank: 'street' }));
    }
    // fabric: every empty plot gets 1 to 4 low blocks
    const mid = (n * n - 1) / 2;
    for (let s = 0; s < n * n; s++) {
      if (s === mid) continue;
      const gx = (s % n) - (n - 1) / 2, gy = Math.floor(s / n) - (n - 1) / 2;
      const at = offset(d.center, gx * PLOT_M, -gy * PLOT_M);
      if (occupied.has(at.join(','))) continue;
      const parts = 1 + (hash(`${d.id}:${s}`) % 4);
      for (let k = 0; k < parts; k++) {
        const qx = parts === 1 ? 0 : (k % 2 === 0 ? -1 : 1) * 12, qy = parts <= 2 ? 0 : (k < 2 ? -1 : 1) * 12;
        const sz = parts === 1 ? 34 : 20;
        fabric.push(poly(chamferedRect(offset(at, qx, qy), sz - rnd(`${d.id}${s}${k}w`) * 6, sz - rnd(`${d.id}${s}${k}d`) * 6, 2), { h: 5 + rnd(`${d.id}${s}${k}h`) * 14 }));
      }
    }
  }

  // a belt of fabric along the ring road, so the city reads as continuous between districts
  for (let k = 0; k < 140; k++) {
    const ang = (k / 140) * 360;
    const r = DISTRICT_RING_M + (k % 2 === 0 ? -1 : 1) * (40 + rnd(`belt${k}`) * 35);
    const at = polar(hq, r, ang);
    if (w.districts.some((d) => d.ring && Math.abs(at[0] - d.center[0]) * 111320 * Math.cos((hq[1] * Math.PI) / 180) < d.sizeM / 2 + 30 && Math.abs(at[1] - d.center[1]) * 111320 < d.sizeM / 2 + 30)) continue;
    if (rnd(`beltgap${k}`) < 0.25) continue;
    fabric.push(poly(chamferedRect(at, 18 + rnd(`bw${k}`) * 16, 16 + rnd(`bd${k}`) * 12, 2), { h: 4 + rnd(`bh${k}`) * 10 }));
  }

  // lit floors: a repo committed to in the last two weeks shows lit bands, more the more recent
  const windows: Feature<Polygon>[] = [];
  const glow: Feature<Polygon>[] = [];
  for (const b of w.buildings) {
    if (b.smoke) glow.push(poly(loop(b.at, 46, 6, `g${b.projectId}`, 32)));
    const days = b.project.daysSinceCommit;
    if (b.dormant || days == null || days > 14) continue;
    const floors = Math.floor((b.height - 6) / 7);
    const lit = Math.max(1, Math.round(floors * (1 - days / 15)));
    const band = b.ring.map((p): Pt => [b.at[0] + (p[0] - b.at[0]) * 1.025, b.at[1] + (p[1] - b.at[1]) * 1.025]); // follows a real footprint too
    for (let f = 0; f < floors; f++) {
      if (rnd(`${b.projectId}f${f}`) > lit / floors) continue;
      const base = 6 + f * 7;
      windows.push(poly(band, { base, top: base + 2.2 }));
    }
  }

  return {
    windows: fc(windows), glow: fc(glow),
    plateau: fc([poly(loop(hq, reach, 70, 'plateau', 128))]),
    contours: fc(contours), roads: fc(roads), walls: fc(walls), plazas: fc(plazas), fabric: fc(fabric),
  };
}

function bearing(a: Pt, b: Pt): number {
  const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  const dy = b[1] - a[1];
  return (Math.atan2(dx, dy) * 180) / Math.PI;
}
