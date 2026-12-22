// batch 12 reviewer fixes: main.js is not loadable without Electron, so the two scan-path rules are pinned on its source.
//   1. runScan passes -Force to run-pipeline.ps1 (the pipeline's 3-minute gap must not make a pressed Scan a silent no-op).
//   2. the app's own scan and the post-commit rescan mark the window as shown BEFORE reloading it, so the data watcher does not
//      reload a second time for the sidecars the same scan just wrote.
//   node --test dashboard/main-scan-force.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'main.js'), 'utf8');

test('runScan starts the pipeline with -Force', () => {
  const spawnLine = src.split('\n').find((l) => l.includes('PIPELINE]') || l.includes('PIPELINE,'));
  assert.ok(spawnLine, 'the spawn line is found');
  assert.match(spawnLine, /'-File', PIPELINE, '-Force'/);
});

test('both in-app scan paths set windowShownAt before win.reload()', () => {
  const lines = src.split('\n').filter((l) => /selfWrite\.note\(\); rebuildData\(\);/.test(l) && l.includes('win.reload()'));
  assert.equal(lines.length, 2, 'runScan close handler and the do-commit rescan');
  for (const l of lines) assert.ok(l.indexOf('windowShownAt = Date.now()') > -1 && l.indexOf('windowShownAt = Date.now()') < l.indexOf('win.reload()'), l.trim().slice(0, 80));
});
