// Saves the real building footprints around your HQ pin into data/world/buildings.geojson (gitignored).
//   node tools/world-buildings.mjs [--km 2] [--at <lng>,<lat>]
// Optional: without a saved copy the map reads the same buildings live from Overture Maps at every load. A saved copy
// starts faster, works offline and can cover more ground. Needs `npm install` in maps-hq/ once; no key, no Python.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

  let lib;
  try { lib = await import('../maps-hq/src/world/overture.mjs'); } catch { throw new Error('Run npm install in maps-hq/ first.'); }
  const { release, collection } = await lib.fetchFootprints(at[0], at[1], km);
  if (!collection.features.length) throw new Error('No buildings there. Nothing was changed.');
  const out = path.join(DATA, 'world', 'buildings.geojson');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(collection));
  fs.renameSync(tmp, out);
  const est = collection.features.filter((f) => f.properties.est).length;
  console.log(`${collection.features.length} real buildings saved (Overture ${release}), ${est} with an estimated height. Reload the map (ground must be 'real').`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch((e) => { console.error(`${e.message}${e.cause?.code ? ` (${e.cause.code})` : ''}`); process.exit(1); });
