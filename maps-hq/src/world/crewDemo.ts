/**
 * An INVENTED crew on the fixture's repos, looping, so the dev page shows a live map without the app. PURE:
 * the same moment and the same answers always give the same crew.
 */
import type { Crew, Doing, Session } from './crew';

type Beat = [atS: number, doing: Doing];
type Actor = { id: number; projectId: string | null; project: string; tool?: string; helpers?: number; beats: Beat[] };

export const DEMO_LOOP_S = 60;
const CAST: Actor[] = [
  { id: 1, projectId: 'lantern-site', project: 'Lantern Site', beats: [[0, 'typing'], [18, 'testing'], [34, 'typing'], [50, 'testing']] },
  { id: 2, projectId: 'lantern-site', project: 'Lantern Site', helpers: 3, beats: [[0, 'running'], [26, 'reading'], [44, 'running']] },
  { id: 3, projectId: 'orchard-portal', project: 'Orchard Portal', tool: 'Bash', beats: [[0, 'typing'], [6, 'waiting']] },
  { id: 4, projectId: 'studio-hub', project: 'Studio Hub', beats: [[0, 'testing'], [22, 'thinking'], [38, 'testing']] },
  { id: 5, projectId: 'studio-site', project: 'Studio Site', beats: [[0, 'thinking'], [12, 'reading'], [30, 'question']] },
  { id: 6, projectId: 'field-notes', project: 'Field Notes', beats: [[0, 'reading'], [24, 'typing'], [46, 'done']] },
  { id: 7, projectId: null, project: '', beats: [[0, 'quiet'], [40, 'thinking']] },
];

const hex = (n: number) => n.toString(16).padStart(12, '0');

/** The crew `ms` after the page opened. `answered` holds the asks the visitor has answered: those sessions go on. */
export function demoCrew(ms: number, startedAt: number, answered: ReadonlyMap<string, 'approve' | 'deny'> = new Map()): Crew {
  const loop = Math.floor(ms / 1000 / DEMO_LOOP_S);
  const t = (ms / 1000) % DEMO_LOOP_S;
  const iso = (s: number) => new Date(startedAt + (loop * DEMO_LOOP_S + s) * 1000).toISOString();
  const sessions: Session[] = CAST.map((a) => {
    const [at, planned] = a.beats.filter(([s]) => s <= t).at(-1)!;
    const askRef = hex(0xa00000 + loop * 16 + a.id);
    const said = planned === 'waiting' ? answered.get(askRef) : undefined;
    const doing: Doing = said === 'approve' ? 'running' : said === 'deny' ? 'thinking' : planned;
    return {
      ref: hex(0xc00000 + a.id), projectId: a.projectId, project: a.project, doing, since: iso(at), lastAt: iso(Math.floor(t)),
      helpers: doing === 'running' ? a.helpers ?? 0 : 0,
      ask: doing === 'waiting' ? { ref: askRef, tool: a.tool ?? 'Bash', since: iso(at) } : null,
    };
  });
  // the revision moves only when somebody does something else, like the real one
  return { rev: `${loop}:${sessions.map((s) => s.doing).join()}`, wired: true, sessions };
}
