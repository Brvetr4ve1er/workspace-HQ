/**
 * The crew: Claude Code sessions as the bridge tells them (CONTRACT "Live wire", GET /world/crew). PURE.
 * Shape, validation, who stands where, which buildings are lit, and the plain words for each state.
 * A session never carries a path, a command, a file name or a prompt, so none can show here.
 */
import type { Pt } from './geo';
import type { World } from './model';

export const DOINGS = ['waiting', 'question', 'thinking', 'reading', 'typing', 'running', 'testing', 'done', 'quiet'] as const;
export type Doing = (typeof DOINGS)[number];
export type Ask = { ref: string; tool: string; since: string };
export type Session = {
  ref: string; projectId: string | null; project: string; doing: Doing;
  since: string; lastAt: string; helpers: number; ask: Ask | null;
};
export type Rev = number | string;
export type Crew = { rev: Rev; wired: boolean; sessions: Session[] };

export const MAX_SESSIONS = 24;
const REF_RE = /^[0-9a-f]{12}$/;

/** Short words for the legend and the hover label. */
export const DOING_LABEL: Record<Doing, string> = {
  waiting: 'Waiting for you', question: 'Asked you', thinking: 'Thinking', reading: 'Reading', typing: 'Typing',
  running: 'Running', testing: 'Testing', done: 'Turn finished', quiet: 'Quiet',
};
/** A whole sentence for the card. */
export const DOING_WORDS: Record<Doing, string> = {
  waiting: 'Asked for your yes or no. If you already answered in its terminal, it is running.',
  question: 'Asked you something. Answer in its terminal.',
  thinking: 'Working out what to do next.',
  reading: 'Reading files.',
  typing: 'Writing files.',
  running: 'Running a command.',
  testing: 'Running the tests.',
  done: 'Finished its turn. The next word is yours.',
  quiet: 'Nothing heard from it for a while.',
};

export const needsOwner = (s: Session) => s.doing === 'waiting' || s.doing === 'question';

const obj = (x: unknown): Record<string, unknown> | null => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const isoOf = (x: unknown): string | null => (typeof x === 'string' && x.length <= 40 && !Number.isNaN(Date.parse(x)) ? x : null);

function readAsk(x: unknown): Ask | null {
  const a = obj(x);
  const since = isoOf(a?.since);
  if (!a || !since || typeof a.ref !== 'string' || !REF_RE.test(a.ref) || typeof a.tool !== 'string' || !a.tool) return null;
  return { ref: a.ref, tool: a.tool.slice(0, 40), since };
}

/** The bridge's answer, checked. A session with a wrong field is left out; a wrong envelope is null. */
export function readCrew(body: unknown): Crew | null {
  const c = obj(obj(body)?.crew);
  if (!c || !Array.isArray(c.sessions)) return null;
  const rev = c.rev;
  if (!(typeof rev === 'number' && Number.isFinite(rev)) && !(typeof rev === 'string' && rev !== '' && rev.length <= 64)) return null;
  const seen = new Set<string>();
  const sessions: Session[] = [];
  for (const raw of c.sessions) {
    const s = obj(raw);
    const since = isoOf(s?.since);
    if (!s || !since || typeof s.ref !== 'string' || !REF_RE.test(s.ref) || seen.has(s.ref)) continue;
    if (!DOINGS.includes(s.doing as Doing)) continue;
    seen.add(s.ref);
    sessions.push({
      ref: s.ref, doing: s.doing as Doing, since, lastAt: isoOf(s.lastAt) ?? since,
      projectId: typeof s.projectId === 'string' && s.projectId ? s.projectId : null,
      project: typeof s.project === 'string' ? s.project.slice(0, 80) : '',
      helpers: typeof s.helpers === 'number' && s.helpers > 0 ? Math.min(99, Math.floor(s.helpers)) : 0,
      ask: readAsk(s.ask),
    });
    if (sessions.length === MAX_SESSIONS) break;
  }
  return { rev, wired: c.wired === true, sessions };
}

/** The name to say. A session outside every scanned project has none. */
export const crewName = (s: Session) => s.project || 'Outside your projects';

export const HQ_SITE = '#hq';
export type Site = { id: string; at: Pt; ring: Pt[] | null; height: number };
export type Spot = { session: Session; site: string; at: Pt; dx: number; dy: number };

const PER_ROW = 4;
const STEP_X = 34, STEP_Y = 40;
/** How far below its anchor a character's head starts, so the markers on the roof stay clickable. */
const CLEAR_Y = 16;

export function siteOf(s: Session, world: World): Site {
  const b = s.projectId ? world.buildings.find((x) => x.projectId === s.projectId) : undefined;
  return b ? { id: b.projectId, at: b.at, ring: b.ring, height: b.height } : { id: HQ_SITE, at: world.hq, ring: null, height: 0 };
}

/**
 * Where everyone stands: at the foot of their repo's building, or at HQ. Several at one place fan out in rows.
 * Offsets are pixels on the screen; the order is by ref, so nobody swaps places when a state changes.
 */
export function placeCrew(sessions: Session[], world: World): Spot[] {
  const groups = new Map<string, { site: Site; list: Session[] }>();
  for (const s of [...sessions].sort((a, z) => (a.ref < z.ref ? -1 : 1))) {
    const site = siteOf(s, world);
    const g = groups.get(site.id) ?? { site, list: [] };
    g.list.push(s);
    groups.set(site.id, g);
  }
  const out: Spot[] = [];
  for (const { site, list } of groups.values()) {
    list.forEach((session, i) => {
      const row = Math.floor(i / PER_ROW);
      const inRow = Math.min(PER_ROW, list.length - row * PER_ROW);
      out.push({ session, site: site.id, at: site.at, dx: ((i % PER_ROW) - (inRow - 1) / 2) * STEP_X, dy: CLEAR_Y + row * STEP_Y });
    });
  }
  return out;
}

export type Box = { id: string; x: number; y: number; w: number; h: number };
const NUDGE_MAX = 90;

/** The screen box of each place's group, from where its anchor falls on the screen. */
export function groupBoxes(spots: Spot[], toScreen: (at: Pt) => { x: number; y: number }): Box[] {
  const by = new Map<string, Spot[]>();
  for (const s of spots) by.set(s.site, [...(by.get(s.site) ?? []), s]);
  return [...by].map(([id, l]) => {
    const p = toScreen(l[0].at);
    const w = Math.max(...l.map((s) => s.dx)) * 2 + STEP_X + 6, h = Math.max(...l.map((s) => s.dy)) - CLEAR_Y + STEP_Y;
    return { id, x: p.x, y: p.y + CLEAR_Y + h / 2, w, h };
  });
}

/** How many pixels each group steps sideways so that neighbouring buildings' crews never cover each other. */
export function spread(boxes: Box[]): Map<string, number> {
  const b = [...boxes].sort((a, z) => a.x - z.x || (a.id < z.id ? -1 : 1)).map((x) => ({ ...x, at: x.x }));
  for (let pass = 0, moved = true; moved && pass < 24; pass++) {
    moved = false;
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
      const over = (b[i].w + b[j].w) / 2 - (b[j].at - b[i].at);
      if (over <= 0.5 || Math.abs(b[i].y - b[j].y) >= (b[i].h + b[j].h) / 2) continue;
      if (b[j].at - b[i].at <= -(b[i].w + b[j].w) / 2) continue; // already past each other
      b[i].at -= over / 2; b[j].at += over / 2;
      moved = true;
    }
  }
  return new Map(b.map((x) => [x.id, Math.round(Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, x.at - x.x)))]));
}

/** The places where somebody waits for the owner, once each. */
export function litSites(sessions: Session[], world: World): Site[] {
  const out = new Map<string, Site>();
  for (const s of sessions) if (needsOwner(s)) { const site = siteOf(s, world); out.set(site.id, site); }
  return [...out.values()];
}

/** Sessions that have just started to need the owner (or ask something new). The first read never counts as news. */
export function newCalls(prev: Session[] | null, next: Session[]): Session[] {
  if (!prev) return [];
  const before = new Map(prev.map((s) => [s.ref, s]));
  return next.filter((s) => {
    if (!needsOwner(s)) return false;
    const p = before.get(s.ref);
    return !p || p.doing !== s.doing || (s.ask != null && p.ask?.ref !== s.ask.ref);
  });
}

export function crewCounts(sessions: Session[]): { doing: Doing; n: number }[] {
  return DOINGS.map((doing) => ({ doing, n: sessions.filter((s) => s.doing === doing).length })).filter((x) => x.n > 0);
}

/** "42 s", "3 min 05 s", "2 h 10 min". Never negative. */
export function elapsed(sinceIso: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(sinceIso)) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${two(s % 60)} s`;
  return `${Math.floor(s / 3600)} h ${two(Math.floor((s % 3600) / 60))} min`;
}
