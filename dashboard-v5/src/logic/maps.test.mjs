// The MAPS HQ row: one click, one call; a failure or a missing bridge is said, never silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapsLogic, MAPS_OFF, MAPS_FAILED } from './maps.js';

const rig = (hq) => { const toasts = []; return { toasts, self: Object.assign(Object.create(mapsLogic), { hq, state: {}, setState(p) { Object.assign(this.state, p); }, toast: (k, t) => toasts.push([k, t]) }) }; };

test('opened and building are quiet and close the More sheet', async () => {
  for (const state of ['opened', 'building']) {
    let n = 0; const { self, toasts } = rig({ world: { open: async () => { n++; return { state }; } } });
    self.state.moreOpen = true;
    assert.equal(await self.openMaps(), true); assert.equal(n, 1); assert.deepEqual(toasts, []); assert.equal(self.state.moreOpen, false);
  }
});
test('a refusal, a throw, or no desktop bridge is said', async () => {
  for (const open of [async () => ({ state: 'failed' }), async () => { throw new Error('x'); }]) { const { self, toasts } = rig({ world: { open } }); assert.equal(await self.openMaps(), false); assert.deepEqual(toasts, [['error', MAPS_FAILED]]); }
  const { self, toasts } = rig(null); assert.equal(await self.openMaps(), false); assert.deepEqual(toasts, [['error', MAPS_OFF]]);
});
