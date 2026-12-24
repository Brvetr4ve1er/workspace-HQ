import { useRef, useState } from 'react';
import { sendAct, type Act, type Said } from '../world/act';
import type { Source } from '../world/source';

/** A verb that acts in the app right from the card. One click is one call; the app's own line comes back. */
export function ActButton({ act, source, onLine, onDone }: { act: Act; source: Source; onLine: (line: string) => void; onDone: (r: Said) => void }) {
  const [busy, setBusy] = useState(false);
  const flying = useRef(false);
  const LABEL: Record<Act['verb'], string> = { 'set-aside': 'Set aside', 'quest-done': 'Mark done', 'open-workspace': 'Open workspace' };
  const run = async () => {
    if (flying.current) return;
    flying.current = true;
    setBusy(true);
    onLine(act.verb === 'open-workspace' ? 'WorkspaceHQ asks you first, in its own window.' : 'Telling WorkspaceHQ…');
    const r = await sendAct(source, act);
    flying.current = false;
    setBusy(false);
    onLine(r.line);
    onDone(r);
  };
  return <button type="button" className="btn" aria-disabled={busy} onClick={run}>{LABEL[act.verb]}</button>;
}
