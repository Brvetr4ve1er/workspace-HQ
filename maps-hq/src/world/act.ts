/**
 * The two things the map may ask the app to DO: answer a permission prompt, and three small verbs (CONTRACT
 * "Live wire"). Every result is a line in words, and only what the app said happened is said to have happened.
 */
import type { Source } from './source';

export type Said = { ok: boolean; line: string };
export type Answer = 'approve' | 'deny';
export type Act = { verb: 'set-aside'; ref: string } | { verb: 'quest-done'; id: string } | { verb: 'open-workspace'; id: string };

const DOWN = 'WorkspaceHQ is not running. Nothing was sent.';
const LOST = 'The connection to WorkspaceHQ was lost before it answered. Look there to see what happened.';

/** What the app answered to approve or deny, as one honest line. */
export function answerLine(status: number, body: { ok?: unknown; result?: unknown; error?: unknown } | null): Said {
  if (status === 200 && body?.ok) {
    if (body.result === 'approved') return { ok: true, line: 'Approved once. Claude goes on.' };
    if (body.result === 'denied') return { ok: true, line: 'Denied. Claude was told no.' };
    if (body.result === 'left') return { ok: true, line: 'Left as it is. Answer it in its terminal.' };
  }
  if (status === 404) return { ok: false, line: 'It is not waiting any more. Nothing was sent from here.' };
  if (status === 409) return { ok: false, line: 'WorkspaceHQ already has a question open. Answer that one first.' };
  if (status === 422) return { ok: false, line: 'This one is too long to show you in full, so it cannot be approved here. Answer it in its terminal.' };
  return { ok: false, line: typeof body?.error === 'string' && body.error ? body.error : `The app answered ${status}. Look at its terminal to be sure.` };
}

async function post(src: Source, path: string, payload: unknown): Promise<{ status: number; body: Record<string, unknown> | null } | string> {
  if (!src.key) return 'No key. Open the map from WorkspaceHQ.';
  const t0 = Date.now();
  try {
    const r = await fetch(path, {
      method: 'POST', headers: { 'X-HQ-World': src.key, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  } catch {
    return Date.now() - t0 < 1500 ? DOWN : LOST; // a refused connection fails at once, an open dialog does not
  }
}

export async function sendAnswer(src: Source, ask: string, answer: Answer): Promise<Said> {
  if (src.mode === 'demo') {
    return { ok: true, line: answer === 'approve' ? 'Demo map: in WorkspaceHQ you would now read the exact command and approve it there.' : 'Demo map: in WorkspaceHQ Claude would now be told no.' };
  }
  const r = await post(src, '/world/answer', { ask, answer });
  return typeof r === 'string' ? { ok: false, line: r } : answerLine(r.status, r.body);
}

const DEMO_ACT: Record<Act['verb'], string> = {
  'set-aside': 'Demo map: in WorkspaceHQ this sets the row aside.',
  'quest-done': 'Demo map: in WorkspaceHQ this marks the quest done.',
  'open-workspace': 'Demo map: WorkspaceHQ asks you first, then opens the workspace.',
};

export async function sendAct(src: Source, act: Act): Promise<Said> {
  if (src.mode === 'demo') return { ok: true, line: DEMO_ACT[act.verb] };
  const r = await post(src, '/world/act', act);
  if (typeof r === 'string') return { ok: false, line: r };
  const line = typeof r.body?.line === 'string' ? r.body.line : null;
  if (r.status === 200 && r.body?.ok) return { ok: true, line: line ?? 'Done in WorkspaceHQ.' };
  return { ok: false, line: typeof r.body?.error === 'string' ? r.body.error : line ?? `The app answered ${r.status}` };
}
