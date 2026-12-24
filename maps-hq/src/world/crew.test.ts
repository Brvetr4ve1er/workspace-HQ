import { describe, expect, it } from 'vitest';
import { crewCounts, crewName, DOINGS, elapsed, groupBoxes, HQ_SITE, litSites, newCalls, placeCrew, readCrew, spread, type Session } from './crew';
import { DEMO_LOOP_S, demoCrew } from './crewDemo';
import { answerLine, sendAct, sendAnswer } from './act';
import { FIXTURE } from './fixture';
import { buildWorld } from './model';
import { crewSvg } from '../map/crewSprites';

const world = buildWorld(FIXTURE);
const AT = '2026-12-24T10:00:00.000Z';
const ref = (n: number) => n.toString(16).padStart(12, '0');
const raw = (n: number, o: Record<string, unknown> = {}) => ({ ref: ref(n), projectId: 'toolbox', project: 'Toolbox', doing: 'typing', since: AT, lastAt: AT, helpers: 0, ...o });
const session = (n: number, o: Partial<Session> = {}): Session => ({ ...(raw(n) as unknown as Session), ask: null, ...o });
const read = (sessions: unknown, o: Record<string, unknown> = {}) => readCrew({ ok: true, crew: { rev: 1, wired: true, sessions, ...o } });

describe('reading the crew', () => {
  it('takes the contract shape', () => {
    const c = read([raw(1, { doing: 'waiting', helpers: 2, ask: { ref: ref(9), tool: 'Bash', since: AT } })])!;
    expect(c.wired).toBe(true);
    expect(c.sessions[0]).toMatchObject({ ref: ref(1), doing: 'waiting', helpers: 2, ask: { ref: ref(9), tool: 'Bash' } });
  });
  it('a wrong envelope is no crew at all', () => {
    for (const bad of [null, 'x', {}, { crew: {} }, { crew: { rev: 1 } }, { crew: { rev: null, sessions: [] } }, { crew: { rev: NaN, sessions: [] } }]) expect(readCrew(bad)).toBeNull();
    expect(read([], { rev: 'a1' })!.rev).toBe('a1');
  });
  it('leaves out a session it cannot trust and keeps the rest', () => {
    const c = read([raw(1), raw(1), raw(2, { doing: 'dancing' }), raw(3, { since: 'soon' }), raw(4, { ref: '../x' }), null, 7, raw(5)])!;
    expect(c.sessions.map((s) => s.ref)).toEqual([ref(1), ref(5)]);
  });
  it('a broken ask is no ask, counts are whole and at most 24 sessions come through', () => {
    expect(read([raw(1, { ask: { ref: 'nope', tool: 'Bash', since: AT } })])!.sessions[0].ask).toBeNull();
    expect(read([raw(1, { helpers: -3 }), raw(2, { helpers: 2.7 }), raw(3, { helpers: 'many' })])!.sessions.map((s) => s.helpers)).toEqual([0, 2, 0]);
    expect(read(Array.from({ length: 40 }, (_, i) => raw(i)))!.sessions).toHaveLength(24);
  });
});

describe('where they stand', () => {
  it('at their building, and at HQ when the project is unknown or null', () => {
    const spots = placeCrew([session(1), session(2, { projectId: null }), session(3, { projectId: 'not-on-the-map' })], world);
    expect(spots[0].at).toEqual(world.buildings.find((b) => b.projectId === 'toolbox')!.at);
    expect(spots.slice(1).map((s) => [s.site, s.at])).toEqual([[HQ_SITE, world.hq], [HQ_SITE, world.hq]]);
  });
  it('several in one building fan out, centred, never on the same spot', () => {
    const spots = placeCrew(Array.from({ length: 7 }, (_, i) => session(i)), world);
    expect(new Set(spots.map((s) => `${s.dx},${s.dy}`)).size).toBe(7);
    expect(spots.slice(0, 4).reduce((a, s) => a + s.dx, 0)).toBe(0);
    expect(placeCrew([session(1)], world)[0].dx).toBe(0);
  });
  it('nobody swaps places when a state changes or the list comes in another order', () => {
    const a = [session(1), session(2), session(3)];
    const b = [session(3, { doing: 'waiting' }), session(1), session(2)];
    const pos = (l: Session[]) => placeCrew(l, world).map((s) => [s.session.ref, s.dx, s.dy]);
    expect(pos(b)).toEqual(pos(a));
  });
  it('crews of buildings that stand close step apart on the screen, the rest stay put', () => {
    const spots = placeCrew([session(1), session(2), session(3, { projectId: 'studio-hub' }), session(4, { projectId: null })], world);
    const at: Record<string, number> = { toolbox: 100, 'studio-hub': 110, [HQ_SITE]: 600 };
    const boxes = groupBoxes(spots, (p) => ({ x: at[spots.find((s) => s.at === p)!.site], y: 50 }));
    const by = spread(boxes);
    const box = (id: string) => boxes.find((b) => b.id === id)!;
    expect(box('studio-hub').x + by.get('studio-hub')! - (box('toolbox').x + by.get('toolbox')!)).toBeGreaterThanOrEqual((box('toolbox').w + box('studio-hub').w) / 2 - 1);
    expect(by.get(HQ_SITE)).toBe(0);
    expect(spread(boxes.map((b, i) => ({ ...b, y: i * 200 }))).get('toolbox')).toBe(0);
  });
  it('a place is lit once, only while somebody there needs the owner', () => {
    expect(litSites([session(1), session(2, { doing: 'waiting' }), session(3, { doing: 'question' })], world).map((s) => s.id)).toEqual(['toolbox']);
    expect(litSites([session(1), session(2, { doing: 'done' })], world)).toEqual([]);
  });
});

describe('who has just called', () => {
  const ask = (n: number) => ({ ref: ref(n), tool: 'Bash', since: AT });
  it('the first read is never news', () => expect(newCalls(null, [session(1, { doing: 'waiting' })])).toEqual([]));
  it('starting to wait, a new session that waits and a second ask are news; still waiting is not', () => {
    const w = (n: number) => session(1, { doing: 'waiting', ask: ask(n) });
    expect(newCalls([session(1)], [w(1)])).toHaveLength(1);
    expect(newCalls([], [w(1)])).toHaveLength(1);
    expect(newCalls([w(1)], [w(2)])).toHaveLength(1);
    expect(newCalls([w(1)], [w(1)])).toHaveLength(0);
    expect(newCalls([w(1)], [session(1)])).toHaveLength(0);
  });
});

it('counts by state, the ones that need you first, and says how long', () => {
  expect(crewCounts([session(1), session(2), session(3, { doing: 'waiting' })])).toEqual([{ doing: 'waiting', n: 1 }, { doing: 'typing', n: 2 }]);
  const t = Date.parse(AT);
  expect([-5, 42, 185, 7800].map((s) => elapsed(AT, t + s * 1000))).toEqual(['0 s', '42 s', '3 min 05 s', '2 h 10 min']);
  expect(crewName(session(1, { project: '' }))).toBe('Outside your projects');
});

describe('the invented crew', () => {
  it('is valid at every second, on repos of the fixture, and shows every state in one loop', () => {
    const seen = new Set<string>();
    for (let s = 0; s < DEMO_LOOP_S * 2; s++) {
      const c = demoCrew(s * 1000, 0);
      const checked = readCrew({ crew: { ...c, rev: s } })!;
      expect(checked.sessions).toEqual(c.sessions);
      for (const x of c.sessions) { seen.add(x.doing); if (x.projectId) expect(FIXTURE.projects.some((p) => p.id === x.projectId)).toBe(true); }
    }
    expect([...seen].sort()).toEqual([...DOINGS].sort());
  });
  it('the revision moves only when somebody does something else, and an answer lets the session go on', () => {
    expect(demoCrew(8000, 0).rev).toBe(demoCrew(9000, 0).rev);
    expect(demoCrew(5000, 0).rev).not.toBe(demoCrew(6000, 0).rev);
    const w = demoCrew(8000, 0).sessions.find((s) => s.ask)!;
    const after = (a: 'approve' | 'deny') => demoCrew(9000, 0, new Map([[w.ask!.ref, a]])).sessions.find((s) => s.ref === w.ref)!;
    expect(after('approve')).toMatchObject({ doing: 'running', ask: null });
    expect(after('deny')).toMatchObject({ doing: 'thinking', ask: null });
    expect(demoCrew((DEMO_LOOP_S + 8) * 1000, 0, new Map([[w.ask!.ref, 'approve']])).sessions.find((s) => s.ref === w.ref)!.doing).toBe('waiting');
  });
});

describe('what the app answered, in words', () => {
  it('says approved only when the app said approved', () => {
    expect(answerLine(200, { ok: true, result: 'approved' }).line).toMatch(/^Approved once/);
    for (const [status, body] of [[200, { ok: true, result: 'left' }], [200, { ok: true }], [200, null], [404, {}], [409, {}], [422, {}], [500, null], [429, { error: 'Too many.' }]] as const) {
      expect(answerLine(status, body).line).not.toMatch(/^Approved/);
      expect(answerLine(status, body).line).not.toBe('');
    }
    expect(answerLine(200, { ok: true }).ok).toBe(false);
  });
  it('the demo sends nothing and says so', async () => {
    const demo = { mode: 'demo', key: null } as const;
    for (const r of [await sendAnswer(demo, ref(1), 'approve'), await sendAnswer(demo, ref(1), 'deny'), await sendAct(demo, { verb: 'set-aside', ref: ref(1) })]) expect(r.line).toMatch(/^Demo map/);
  });
});

it('every state has its own drawing', () => {
  expect(new Set(DOINGS.map((d) => crewSvg(d))).size).toBe(DOINGS.length);
});
