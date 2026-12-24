import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKOFF_MAX_MS, backoffMs, HANG_MS, MIN_GAP_MS, POLL_OFF, runPoll, step, type Asked, type PollState } from './crewPoll';
import type { Rev } from './crew';

const asking: PollState = { phase: 'asking', since: 4, fails: 0 };

describe('the poll, step by step', () => {
  it('starts by asking for everything, or waits while the tab is hidden', () => {
    expect(step(POLL_OFF, { type: 'start', hidden: false })[1]).toEqual({ type: 'ask', since: null });
    expect(step(POLL_OFF, { type: 'start', hidden: true })).toEqual([{ ...POLL_OFF, phase: 'hidden' }, { type: 'none' }]);
    expect(step(asking, { type: 'start', hidden: false })).toEqual([asking, { type: 'none' }]);
  });
  it('asks again with the revision it was given, never faster than the gap', () => {
    const [s, a] = step(asking, { type: 'answer', rev: 5, tookMs: 100 });
    expect(a).toEqual({ type: 'rest', ms: MIN_GAP_MS - 100 });
    expect(step(s, { type: 'timer' })[1]).toEqual({ type: 'ask', since: 5 });
    expect(step(asking, { type: 'answer', rev: 5, tookMs: 25_000 })[1]).toEqual({ type: 'rest', ms: 0 });
  });
  it('backs off from 2 s to 30 s, asks afresh after a failure, and forgets the failures on an answer', () => {
    expect([1, 2, 3, 4, 5, 50].map(backoffMs)).toEqual([2000, 4000, 8000, 16000, BACKOFF_MAX_MS, BACKOFF_MAX_MS]);
    const [s, a] = step({ ...asking, fails: 1 }, { type: 'fail' });
    expect([s.since, s.fails, a]).toEqual([null, 2, { type: 'rest', ms: 4000 }]);
    expect(step({ ...asking, fails: 3 }, { type: 'answer', rev: 9, tookMs: 0 })[0].fails).toBe(0);
  });
  it('hidden cancels, visible asks afresh, and nothing wakes a stopped poll', () => {
    const [h, a] = step(asking, { type: 'hidden' });
    expect(a).toEqual({ type: 'cancel' });
    for (const e of [{ type: 'timer' }, { type: 'fail' }, { type: 'answer', rev: 1, tookMs: 0 }] as const) expect(step(h, e)).toEqual([h, { type: 'none' }]);
    expect(step(h, { type: 'visible' })[1]).toEqual({ type: 'ask', since: null });
    for (const e of [{ type: 'timer' }, { type: 'visible' }, { type: 'hidden' }, { type: 'fail' }] as const) expect(step(POLL_OFF, e)).toEqual([POLL_OFF, { type: 'none' }]);
  });
});

describe('the poll, running', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function rig() {
    const calls: { since: Rev | null; signal: AbortSignal; done: (a: Asked) => void }[] = [];
    let vis = () => {};
    const r = { calls, isHidden: false, got: [] as Rev[], fails: [] as number[], listening: 0, flip(h: boolean) { r.isHidden = h; vis(); } };
    const start = () => runPoll({
      ask: (since, signal) => new Promise((done, no) => { calls.push({ since, signal, done }); signal.addEventListener('abort', () => no(new Error('aborted'))); }),
      onCrew: (c) => r.got.push(c.rev), onFail: (_e, n) => r.fails.push(n), hidden: () => r.isHidden,
      onVisibility: (cb) => { vis = cb; r.listening++; return () => { r.listening--; }; },
    });
    return { r, start, open: () => calls.filter((c) => !c.signal.aborted).length };
  }
  const crew = (rev: Rev): Asked => ({ ok: true, crew: { rev, wired: true, sessions: [] } });

  it('mounted twice, as StrictMode does, only one request is open and the first is aborted', async () => {
    const { r, start, open } = rig();
    start()();
    const stop = start();
    await vi.advanceTimersByTimeAsync(0);
    expect([r.calls.length, open(), r.listening]).toEqual([2, 1, 1]);
    r.calls[1].done(crew(1));
    await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
    expect(r.got).toEqual([1]);
    expect(r.calls.at(-1)!.since).toBe(1);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect([r.calls.length, r.listening, r.fails]).toEqual([3, 0, []]);
    expect(r.calls[2].signal.aborted).toBe(true);
  });
  it('a hidden tab aborts and stays silent; coming back asks once', async () => {
    const { r, start } = rig();
    const stop = start();
    r.flip(true);
    await vi.advanceTimersByTimeAsync(300_000);
    expect([r.calls.length, r.fails.length]).toEqual([1, 0]);
    r.flip(false);
    r.flip(false);
    expect(r.calls.length).toBe(2);
    stop();
  });
  it('an app that is down is asked again after 2 s then 4 s, and a dead connection is given up', async () => {
    const { r, start } = rig();
    const stop = start();
    r.calls[0].done({ ok: false, error: 'down' });
    await vi.advanceTimersByTimeAsync(1999);
    expect(r.calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.calls.length).toBe(2);
    await vi.advanceTimersByTimeAsync(HANG_MS);
    expect([r.calls[1].signal.aborted, r.fails]).toEqual([true, [1, 2]]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(r.calls.length).toBe(3);
    r.calls[2].done(crew(7));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.got).toEqual([7]);
    stop();
  });
});
