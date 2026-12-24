/** The pure half of the Google 3D layer: credits, error words. Tested without a GPU. */
export const GOOGLE_ROOT = 'https://tile.googleapis.com/v1/3dtiles/root.json';

/** Credits arrive per tile as "Google; Airbus; Landsat / Copernicus". Show the most frequent first, as Google asks. */
export function rankCredits(counts: Map<string, number>): string[] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}
export function addCredits(counts: Map<string, number>, copyright: unknown): boolean {
  if (typeof copyright !== 'string') return false;
  let changed = false;
  for (const raw of copyright.split(';')) {
    const c = raw.trim().slice(0, 60);
    if (!c) continue;
    changed ||= !counts.has(c);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return changed;
}

/** Why the tiles did not come, in words the owner can act on. */
export function explainError(err: unknown): string {
  const m = String((err as { message?: string })?.message ?? err ?? '');
  if (/\b403\b/.test(m)) return 'Google refused the key: turn on the Map Tiles API for it, and allow http://127.0.0.1:47821/* as a website.';
  if (/\b429\b/.test(m)) return 'Google says the daily tile quota is used up.';
  if (/\b400\b/.test(m)) return 'Google did not accept the request: check the key was copied whole.';
  return 'Google 3D tiles could not load (offline, or blocked).';
}

type Mat = ArrayLike<number>;
type Prim = { attributes: { POSITION?: { value: ArrayLike<number> } }; indices?: { value: ArrayLike<number> } };
type Node = { matrix?: Mat; translation?: number[]; rotation?: number[]; scale?: number[]; children?: Node[]; mesh?: { primitives?: Prim[] } };
/** A loaded tile: a glTF scene, the matrix that puts it in metres east/north/up, and where that frame starts. */
export type TileContent = { gltf?: { scene?: number | Node; scenes?: { nodes?: Node[] }[] }; modelMatrix?: Mat; cartographicOrigin?: ArrayLike<number> };

const mul = (a: Mat, b: Mat): number[] => {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
};
function local(n: Node): Mat | null {
  if (n.matrix) return n.matrix;
  if (!n.translation && !n.rotation && !n.scale) return null;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [a, b, c] = n.scale ?? [1, 1, 1], t = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0,
    t[0], t[1], t[2], 1];
}

const R = 6371008;
const AROUND = [[0, 0], [40, 0], [-40, 0], [0, 40], [0, -40], [28, 28], [-28, 28], [28, -28], [-28, -28]];

/**
 * How high the street is at a place, read off one tile's mesh: vertical rays at the place and eight points 40 m around it,
 * and the second lowest hit, so roofs and one odd hole do not count. Null when the tile does not cover the place.
 */
export function groundHeight(c: TileContent, at: [number, number]): number | null {
  const o = c.cartographicOrigin, scene = c.gltf?.scenes?.[typeof c.gltf.scene === 'number' ? c.gltf.scene : 0];
  if (!o || !c.modelMatrix || !scene) return null;
  const rad = Math.PI / 180;
  const ex = (at[0] - o[0]) * rad * R * Math.cos(at[1] * rad), ny = (at[1] - o[1]) * rad * R;
  if (Math.hypot(ex, ny) > 100_000) return null; // the flat frame no longer holds that far out
  const top = AROUND.map(() => -Infinity);

  const visit = (n: Node, parent: Mat) => {
    const l = local(n), m = l ? mul(parent, l) : parent;
    for (const p of n.mesh?.primitives ?? []) {
      const v = p.attributes.POSITION?.value;
      if (!v) continue;
      const ix = p.indices?.value, count = ix ? ix.length : v.length / 3;
      const pt = (k: number) => {
        const i = (ix ? ix[k] : k) * 3, x = v[i], y = v[i + 1], z = v[i + 2];
        return [m[0] * x + m[4] * y + m[8] * z + m[12] - ex, m[1] * x + m[5] * y + m[9] * z + m[13] - ny, m[2] * x + m[6] * y + m[10] * z + m[14]];
      };
      for (let k = 0; k + 2 < count; k += 3) {
        const a = pt(k), b = pt(k + 1), d = pt(k + 2);
        if (Math.min(a[0], b[0], d[0]) > 40 || Math.max(a[0], b[0], d[0]) < -40 || Math.min(a[1], b[1], d[1]) > 40 || Math.max(a[1], b[1], d[1]) < -40) continue;
        const det = (b[1] - d[1]) * (a[0] - d[0]) + (d[0] - b[0]) * (a[1] - d[1]);
        if (Math.abs(det) < 1e-9) continue; // a wall seen from above
        AROUND.forEach(([x, y], j) => {
          const s = ((b[1] - d[1]) * (x - d[0]) + (d[0] - b[0]) * (y - d[1])) / det;
          const t = ((d[1] - a[1]) * (x - d[0]) + (a[0] - d[0]) * (y - d[1])) / det;
          if (s < 0 || t < 0 || s + t > 1) return;
          top[j] = Math.max(top[j], s * a[2] + t * b[2] + (1 - s - t) * d[2]);
        });
      }
    }
    for (const ch of n.children ?? []) visit(ch, m);
  };
  for (const n of scene.nodes ?? []) visit(n, c.modelMatrix);
  const hits = top.filter(Number.isFinite).sort((a, b) => a - b);
  if (!hits.length) return null;
  return o[2] + hits[Math.min(1, hits.length - 1)] + (ex * ex + ny * ny) / (2 * R); // the frame is flat, the earth is not
}

/** Moves the whole city down by `m` metres at one place, in the earth-centred frame the tiles come in. */
export function lowerBy(m: number, at: [number, number]): number[] {
  const lng = (at[0] * Math.PI) / 180, lat = (at[1] * Math.PI) / 180;
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -m * Math.cos(lat) * Math.cos(lng), -m * Math.cos(lat) * Math.sin(lng), -m * Math.sin(lat), 1];
}
