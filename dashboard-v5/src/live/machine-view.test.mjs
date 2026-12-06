// node --test dashboard-v5/src/live/machine-view.test.mjs — System › Machine, what can be acted on. Invented values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { machineView, railLine, scanAge, liveAge, spanText, LEAD_ORDER } from './machine-view.mjs';

const NOW = Date.parse('2026-12-06T12:00:00');
const org = (id, o = {}) => ({ id, label: o.label || id.toUpperCase(), kind: o.kind || 'issue', value: o.value ?? 5, unit: o.unit ?? '', status: o.status || 'grace', diagnosis: o.diagnosis || id + ' line', teaching: 'plain', fixes: [] });
const report = (o = {}) => ({
  scanned_at: '2026-12-06T09:00:00', host: { vramGB: 8 },
  organs: [org('cpu', { kind: 'reading', value: 13, unit: '% load', label: 'Processor' }), org('network', { kind: 'reading', value: 4, unit: 'ms', label: 'Network' }), org('updates'), org('temp'), org('startup', { value: 3, unit: 'apps', label: 'Startup' }), org('battery'), org('gpu', { value: 55, unit: '°C', label: 'Graphics' }), org('disk', { value: 120, unit: 'GB free', label: 'Storage' }), org('ram', { value: 85, unit: '% in use', label: 'Memory', status: 'ember' }), org('restart', { value: 12, unit: 'days up', label: 'Restart', status: 'ember' })],
  detail: { startup: { enabled: ['App A'], disabled: ['App B', 'App C'], unknown: [] }, unreadable: ['CPU temperature'], gpuPeak: { c: 88, at: '2026-12-04T10:00:00' }, memory: { totalGB: 16 } },
  ...o,
});
const sample = (o = {}) => ({ at: '2026-12-06T11:58:00', availMB: 2600, commitPct: 70, totalMB: 16384, uptimeHrs: 300, rebootPending: true, gpuTempC: 61, ...o });

test('the lead is the actionable organs in the plan order; CPU, network and graphics memory are readings', () => {
  const v = machineView({ pcHealth: report(), live: null, now: NOW });
  assert.deepEqual(v.lead.map((r) => r.id), ['restart', 'ram', 'disk', 'gpu', 'battery', 'startup', 'temp', 'updates']);
  assert.deepEqual(LEAD_ORDER.slice(0, 6), ['restart', 'ram', 'disk', 'gpu', 'battery', 'startup']);
  assert.deepEqual(v.readings.map((r) => r.k), ['Processor', 'Network', 'Graphics memory']);
  assert.equal(v.readings[0].v, '13 % load when the scan looked');
  assert.equal(v.readings[2].v, '8 GB');
  assert.equal(v.lead.find((r) => r.id === 'ram').tone, 'warn');
  assert.equal(v.lead.find((r) => r.id === 'disk').value, '120 GB free');
  assert.deepEqual(v.startupOff, ['App B', 'App C']);
  assert.deepEqual(v.unreadable, ['CPU temperature']);
});

test('every figure shows its age: measured N ago during a scan, or live', () => {
  const v = machineView({ pcHealth: report(), live: sample(), now: NOW });
  assert.equal(v.lead.find((r) => r.id === 'disk').age, 'measured 3 h ago, during a scan');
  assert.equal(v.lead.find((r) => r.id === 'ram').age, 'live');
  assert.equal(v.lead.find((r) => r.id === 'restart').live, true);
  assert.equal(v.lead.find((r) => r.id === 'disk').live, false);
  assert.ok(v.readings.every((r) => /during a scan$/.test(r.age)));
  assert.equal(scanAge('2026-12-06T11:59:40', NOW), 'measured just now, during a scan');
  assert.equal(scanAge('2026-12-04T12:00:00', NOW), 'measured 2 days ago, during a scan');
  assert.equal(scanAge(undefined, NOW), 'measured at an unknown time, during a scan');
  assert.equal(liveAge('2026-12-06T11:59:00', NOW), 'live');
  assert.equal(liveAge('2026-12-06T11:50:00', NOW), 'live reading 10 min ago');
  assert.equal(spanText(10), 'under a minute');
  assert.equal(spanText(90 * 60e3), '1 h');
});

test('a live reading overlays memory, restart and GPU temperature, and nothing else', () => {
  const v = machineView({ pcHealth: report(), live: sample(), now: NOW });
  const ram = v.lead.find((r) => r.id === 'ram'), rs = v.lead.find((r) => r.id === 'restart'), gpu = v.lead.find((r) => r.id === 'gpu');
  assert.equal(ram.value, '84% in use');
  assert.match(ram.line, /2\.5 GB available of 16 GB · commit charge 70%/);
  assert.equal(ram.tone, 'ok');
  assert.equal(machineView({ pcHealth: report(), live: sample({ availMB: 1500 }), now: NOW }).lead.find((r) => r.id === 'ram').tone, 'warn');
  assert.equal(rs.value, '12 days up');
  assert.match(rs.line, /restart is pending.*up 12 days/);
  assert.equal(gpu.value, '61 °C');
  assert.match(gpu.line, /61 °C now · hottest this week 88 °C on 2026-12-04/);
  assert.equal(gpu.tone, 'ok');
  assert.equal(v.lead.find((r) => r.id === 'battery').live, false);
  // critical memory shows bad; a hot card shows its tone
  assert.equal(machineView({ pcHealth: report(), live: sample({ availMB: 700 }), now: NOW }).lead.find((r) => r.id === 'ram').tone, 'bad');
  assert.equal(machineView({ pcHealth: report(), live: sample({ gpuTempC: 91 }), now: NOW }).lead.find((r) => r.id === 'gpu').tone, 'bad');
  // no GPU temperature in the live reading: the scan's row stays
  assert.equal(machineView({ pcHealth: report(), live: sample({ gpuTempC: null }), now: NOW }).lead.find((r) => r.id === 'gpu').live, false);
});

test('older sidecars and junk shape without throwing', () => {
  const old = machineView({ pcHealth: { scanned_at: '2026-12-06T09:00:00', organs: [{ id: 'cpu', label: 'CPU', value: 1, unit: '%', status: 'grace' }, { id: 'ram', label: 'RAM', value: 50, unit: '%', status: 'grace' }, null, 7] }, live: null, now: NOW });
  assert.deepEqual(old.lead.map((r) => r.id), ['ram']);
  assert.deepEqual(old.readings.map((r) => r.k), ['CPU']);
  for (const bad of [undefined, null, 'x', [], {}]) assert.deepEqual(machineView({ pcHealth: bad, live: bad, now: NOW }).lead, []);
  assert.equal(machineView({ pcHealth: report(), live: { availMB: 'lots' }, now: NOW }).hasLive, false);
});

test('the rail line reads the live reading while it is under 20 minutes old, else nothing', () => {
  assert.equal(railLine(sample(), NOW), 'Memory 84% in use · 2.5 GB available · live · restart pending');
  assert.equal(railLine(sample({ rebootPending: false }), NOW), 'Memory 84% in use · 2.5 GB available · live');
  assert.equal(railLine(sample({ at: '2026-12-06T11:30:00' }), NOW), null);
  assert.equal(railLine(null, NOW), null);
  assert.equal(railLine({ at: 'x', availMB: 3000 }, NOW), null);
});
