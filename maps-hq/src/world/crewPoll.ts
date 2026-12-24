/**
 * The long poll behind the crew. `step` is the whole state machine, pure; `runPoll` only carries out what it says.
 * One request or one timer at a time, never both: every answer or timer that is not the current one is dropped.
 */
import type { Crew, Rev } from './crew';

export const BACKOFF_MIN_MS = 2_000;
export const BACKOFF_MAX_MS = 30_000;
/** A busy crew must not make the page ask more than once a second. The bridge's hourly cap counts on this gap. */
export const MIN_GAP_MS = 1_100;
/** The bridge answers within 25 s. Much longer means the connection is dead. */
export const HANG_MS = 40_000;

export type PollState = { phase: 'off' | 'asking' | 'resting' | 'hidden'; since: Rev | null; fails: number };
export type PollEvent =
  | { type: 'start'; hidden: boolean } | { type: 'hidden' } | { type: 'visible' } | { type: 'timer' }
  | { type: 'answer'; rev: Rev; tookMs: number } | { type: 'fail' } | { type: 'stop' };
export type PollAction = { type: 'ask'; since: Rev | null } | { type: 'rest'; ms: number } | { type: 'cancel' } | { type: 'none' };

export const POLL_OFF: PollState = { phase: 'off', since: null, fails: 0 };
export const backoffMs = (fails: number) => Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.max(0, fails - 1));

export function step(s: PollState, e: PollEvent): [PollState, PollAction] {
  const none: PollAction = { type: 'none' };
  // asking afresh drops `since`: the app may have restarted and be counting from the beginning again
  const fresh = (fails: number): [PollState, PollAction] => [{ phase: 'asking', since: null, fails }, { type: 'ask', since: null }];
  switch (e.type) {
    case 'start': return s.phase !== 'off' ? [s, none] : e.hidden ? [{ ...s, phase: 'hidden' }, none] : fresh(0);
    case 'stop': return [POLL_OFF, { type: 'cancel' }];
    case 'hidden': return s.phase === 'off' || s.phase === 'hidden' ? [s, none] : [{ phase: 'hidden', since: null, fails: s.fails }, { type: 'cancel' }];
    case 'visible': return s.phase === 'hidden' ? fresh(s.fails) : [s, none];
    case 'timer': return s.phase === 'resting' ? [{ ...s, phase: 'asking' }, { type: 'ask', since: s.since }] : [s, none];
    case 'answer':
      if (s.phase !== 'asking') return [s, none];
      return [{ phase: 'resting', since: e.rev, fails: 0 }, { type: 'rest', ms: Math.max(0, MIN_GAP_MS - e.tookMs) }];
    case 'fail': {
      if (s.phase !== 'asking') return [s, none];
      const fails = s.fails + 1;
      return [{ phase: 'resting', since: null, fails }, { type: 'rest', ms: backoffMs(fails) }];
    }
  }
}

export type Asked = { ok: true; crew: Crew } | { ok: false; error: string };
export type PollDeps = {
  ask: (since: Rev | null, signal: AbortSignal) => Promise<Asked>;
  onCrew: (crew: Crew) => void;
  /** Every failed try, with how many in a row. An answer means contact again. */
  onFail: (error: string, fails: number) => void;
  hidden: () => boolean;
  onVisibility: (cb: () => void) => () => void;
  now?: () => number;
};

/** Starts polling. The returned function stops it for good and aborts whatever is open. */
export function runPoll(d: PollDeps): () => void {
  const now = d.now ?? Date.now;
  let state = POLL_OFF;
  let turn = 0; // goes up on every action: an answer that belongs to an earlier turn is ignored
  let abort: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const send = (e: PollEvent) => {
    const [next, action] = step(state, e);
    state = next;
    if (action.type === 'none') return;
    turn++;
    clearTimeout(timer);
    abort?.abort();
    abort = null;
    if (action.type === 'rest') timer = setTimeout(() => send({ type: 'timer' }), action.ms);
    if (action.type === 'ask') void ask(action.since);
  };
  const ask = async (since: Rev | null) => {
    const mine = turn;
    const t0 = now();
    const ac = new AbortController();
    abort = ac;
    const fail = (error: string) => { send({ type: 'fail' }); d.onFail(error, state.fails); };
    timer = setTimeout(() => fail('WorkspaceHQ stopped answering.'), HANG_MS);
    let r: Asked;
    try { r = await d.ask(since, ac.signal); } catch { r = { ok: false, error: 'WorkspaceHQ is not running.' }; }
    if (mine !== turn) return;
    if (!r.ok) { fail(r.error); return; }
    send({ type: 'answer', rev: r.crew.rev, tookMs: now() - t0 });
    d.onCrew(r.crew);
  };

  const off = d.onVisibility(() => send({ type: d.hidden() ? 'hidden' : 'visible' }));
  send({ type: 'start', hidden: d.hidden() });
  return () => { off(); send({ type: 'stop' }); };
}
