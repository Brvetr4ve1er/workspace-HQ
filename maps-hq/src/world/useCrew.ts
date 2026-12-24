import { useCallback, useEffect, useRef, useState } from 'react';
import { readCrew, type Crew, type Rev } from './crew';
import { runPoll, type Asked } from './crewPoll';
import { demoCrew } from './crewDemo';
import type { Answer } from './act';
import type { Source } from './source';

/** `lost`: why the last few tries failed, in words. The crew is then only the last one seen. */
export type CrewFeed = { crew: Crew | null; lost: string | null; demoAnswer: (ask: string, a: Answer) => void };

const LOST_AFTER = 3; // failed tries in a row: a restart of the app should not flash a warning

async function askBridge(key: string, since: Rev | null, signal: AbortSignal): Promise<Asked> {
  const r = await fetch('/world/crew' + (since == null ? '' : `?since=${encodeURIComponent(String(since))}`), {
    headers: { 'X-HQ-World': key }, cache: 'no-store', signal,
  });
  const body = await r.json().catch(() => null);
  if (r.status === 404) return { ok: false, error: 'This WorkspaceHQ does not know about sessions yet. Update it.' };
  if (!r.ok || !body?.ok) return { ok: false, error: typeof body?.error === 'string' ? body.error : `The app answered ${r.status}` };
  const crew = readCrew(body);
  return crew ? { ok: true, crew } : { ok: false, error: 'WorkspaceHQ sent a crew this map cannot read.' };
}

export function useCrew(source: Source): CrewFeed {
  const [crew, setCrew] = useState<Crew | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const said = useRef(new Map<string, Answer>());
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    if (source.mode === 'demo') {
      const t0 = Date.now();
      const tick = () => { const c = demoCrew(Date.now() - t0, t0, said.current); setCrew((was) => (was?.rev === c.rev ? was : c)); };
      refresh.current = tick;
      tick();
      const t = setInterval(tick, 1000);
      return () => clearInterval(t);
    }
    const key = source.key;
    if (!key) return;
    return runPoll({
      ask: (since, signal) => askBridge(key, since, signal),
      onCrew: (c) => { setCrew(c); setLost(null); },
      onFail: (error, fails) => { if (fails >= LOST_AFTER) setLost(error); },
      hidden: () => document.visibilityState === 'hidden',
      onVisibility: (cb) => { document.addEventListener('visibilitychange', cb); return () => document.removeEventListener('visibilitychange', cb); },
    });
  }, [source]);

  const demoAnswer = useCallback((ask: string, a: Answer) => { said.current.set(ask, a); refresh.current(); }, []);
  return { crew, lost, demoAnswer };
}
