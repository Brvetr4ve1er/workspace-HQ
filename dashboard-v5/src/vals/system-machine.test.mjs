// node --test dashboard-v5/src/vals/system-machine.test.mjs — the lead rows and Readings of System › Machine (batch 12 dish 4). Invented values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { machineLiveVals, MLV_OFF } from './system.js';

const pc = {
  scanned_at: '2026-12-06T09:00:00', host: { vramGB: 8 },
  organs: [
    { id: 'cpu', kind: 'reading', label: 'Processor', value: 13, unit: '% load', status: 'grace' },
    { id: 'ram', kind: 'issue', label: 'Memory', value: 85, unit: '% in use', status: 'ember', diagnosis: '2.4 GB available of 16 GB' },
    { id: 'restart', kind: 'issue', label: 'Restart', value: 12, unit: 'days up', status: 'ember', diagnosis: 'A restart is pending' },
  ],
  detail: { startup: { enabled: ['A'], disabled: ['B'], unknown: [] } },
};
const ctx = (patch = {}) => { const calls = []; const self = { _mlvPatch: (p) => calls.push(p), calls }; return { self, S: { mlv: {}, ...patch }, H: { pcRaw: pc } }; };

test('off the Machine screen the values are one frozen constant', () => {
  const { self, S, H } = ctx();
  assert.equal(machineLiveVals.call(self, S, H, false), MLV_OFF);
  assert.ok(Object.isFrozen(MLV_OFF));
  assert.equal(MLV_OFF.hasLead, false);
});

test('on the Machine screen: the lead rows lead, with colour and age; Readings start collapsed', () => {
  const { self, S, H } = ctx();
  const v = machineLiveVals.call(self, S, H, true);
  assert.equal(v.hasLead, true);
  assert.deepEqual(v.lead.map((r) => r.label), ['Restart', 'Memory']);
  assert.equal(v.lead[1].color, 'var(--orange)');
  assert.match(v.lead[1].age, /^measured .* ago, during a scan$/);
  assert.equal(v.open, false);
  assert.equal(v.toggleLabel, 'Show readings (2)');   // Processor and graphics memory
  assert.deepEqual(v.readings.map((r) => r.k), ['Processor', 'Graphics memory']);
  assert.equal(v.hasStartupOff, true);
  assert.equal(v.startupOffText, 'Switched off in Task Manager (not counted): B');
  v.toggle();
  assert.deepEqual(self.calls, [{ open: true }]);
  assert.equal(machineLiveVals.call(self, { mlv: { open: true } }, H, true).toggleLabel, 'Hide readings (2)');
});

test('a held live reading says live and overlays memory; a failed read is said in words and keeps the last sample', () => {
  const sample = { at: new Date().toISOString(), availMB: 900, commitPct: 70, totalMB: 16384, uptimeHrs: 30, rebootPending: false, gpuTempC: null };
  const { self, S, H } = ctx({ mlv: { sample, error: 'the live probe timed out' } });
  const v = machineLiveVals.call(self, S, H, true);
  const ram = v.lead.find((r) => r.label === 'Memory');
  assert.equal(ram.age, 'live');
  assert.equal(ram.color, 'var(--red)');
  assert.equal(v.hasLiveError, true);
  assert.match(v.liveError, /did not work \(the last one is shown\) · the live probe timed out/);
});

test('no report yet: nothing to lead with, no throw', () => {
  const { self } = ctx();
  const v = machineLiveVals.call(self, { mlv: {} }, { pcRaw: undefined }, true);
  assert.equal(v.hasLead, false);
  assert.equal(v.hasReadings, false);
});
