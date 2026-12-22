// Fetches the real building footprints around your HQ pin into data/world/buildings.geojson (gitignored).
//   node tools/world-buildings.mjs [--km 2] [--at <lng>,<lat>]
// Source: Overture Maps (OpenStreetMap, Google Open Buildings and Microsoft footprints), read by Overture's own tool:
//   pip install overturemaps      (or have uv installed: uvx runs it without installing)
// Overture's servers see the box you ask for. Most footprints carry no height: those get one by size and est:true.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const round = (x) => Math.round(x * 1e6) / 1e6;

function areaM2(ring) {
  const k = Math.cos((ring[0][1] * Math.PI) / 180) * 111320;
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) s += (ring[i][0] - ring[0][0]) * k * (ring[i + 1][1] - ring[0][1]) * 111320 - (ring[i + 1][0] - ring[0][0]) * k * (ring[i][1] - ring[0][1]) * 111320;
  return Math.abs(s) / 2;
}
// A sober guess for a town of low blocks; never presented as measured.
const guess = (m2) => (m2 < 50 ? 3.5 : m2 < 400 ? 7 : m2 < 1500 ? 10 : 8);

export function toFootprints(feature) {
  const g = feature?.geometry, p = feature?.properties ?? {};
  const rings = g?.type === 'Polygon' ? [g.coordinates?.[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map((c) => c?.[0]) : [];
  return rings.filter((r) => Array.isArray(r) && r.length >= 4).map((r) => {
    const known = Number(p.height) > 0 ? Number(p.height) : Number(p.num_floors) > 0 ? Number(p.num_floors) * 3.2 : null;
    return {
      type: 'Feature', properties: { h: round(known ?? guess(areaM2(r))), est: known === null },
      geometry: { type: 'Polygon', coordinates: [r.map(([x, y]) => [round(x), round(y)])] },
    };
  });
}

export function boxAround(lng, lat, km) {
  const dLat = km / 111.32, dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map(round);
}

async function main(argv) {
  const opt = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; };
  const DATA = process.env.HQ_DATA_DIR || path.join(ROOT, 'data');
  let at = opt('--at')?.split(',').map(Number);
  if (!at) {
    try { const { hq } = JSON.parse(fs.readFileSync(path.join(DATA, 'world', 'pins.json'), 'utf8')); at = [hq.lng, hq.lat]; } catch { /* below */ }
  }
  if (!at || at.length !== 2 || !(Math.abs(at[0]) <= 180) || !(Math.abs(at[1]) <= 85)) throw new Error('Set hq in data/world/pins.json first, or pass --at <lng>,<lat>.');
  const km = Number(opt('--km') ?? 2);
  if (!(km > 0 && km <= 5)) throw new Error('--km goes from above 0 to 5.');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overture-'));
  const raw = path.join(dir, 'buildings.jsonl');
  try {
    const args = ['download', `--bbox=${boxAround(at[0], at[1], km).join(',')}`, '-f', 'geojsonseq', '-t', 'building', '-o', raw];
    const tries = [['overturemaps', args], ['uvx', ['overturemaps', ...args]]];
    let ran = false;
    for (const [bin, a] of tries) {
      const r = spawnSync(bin, a, { stdio: ['ignore', 'inherit', 'inherit'] });
      if (r.error?.code === 'ENOENT') continue;
      if (r.error || r.status !== 0) throw new Error(`Overture's download failed (${r.error?.message ?? `exit ${r.status}`}). Nothing was changed.`);
      ran = true; break;
    }
    if (!ran) throw new Error("Overture's tool is not installed: pip install overturemaps");
    const features = [];
    for await (const l of readline.createInterface({ input: fs.createReadStream(raw), crlfDelay: Infinity })) {
      const t = l.replace(/^\x1e/, '').trim();
      if (t) features.push(...toFootprints(JSON.parse(t)));
    }
    if (!features.length) throw new Error('No buildings there. Nothing was changed.');
    const out = path.join(DATA, 'world', 'buildings.geojson');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const tmp = `${out}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ type: 'FeatureCollection', features }));
    fs.renameSync(tmp, out);
    const est = features.filter((f) => f.properties.est).length;
    console.log(`${features.length} real buildings saved, ${est} with an estimated height. Reload the map (ground must be 'real').`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
