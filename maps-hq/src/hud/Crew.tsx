import { useEffect, useRef, useState } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import { crewCounts, crewName, DOING_LABEL, DOING_WORDS, elapsed, needsOwner, newCalls, siteOf, type Session } from '../world/crew';
import { sendAnswer, type Answer, type Said } from '../world/act';
import type { World } from '../world/model';
import type { Source } from '../world/source';
import type { CrewFeed } from '../world/useCrew';
import { crewSvg } from '../map/crewSprites';
import { useUi } from '../ui/store';
import { blip } from './crewSound';
import './crew.css';

const NOBODY: Session[] = [];
const MAX_LINES = 3;

/** One sound when somebody new starts to need the owner, and only with the toggle on. */
export function CrewSound({ sessions }: { sessions?: Session[] }) {
  const prev = useRef<Session[] | null>(null);
  useEffect(() => {
    if (!sessions) return;
    if (newCalls(prev.current, sessions).length && useUi.getState().sound) blip();
    prev.current = sessions;
  }, [sessions]);
  return null;
}

/** The camera moves only from here, on a click. On a phone the card covers the lower half, so the spot goes higher. */
function goTo(map: MLMap | null, world: World, s: Session) {
  if (!map) return;
  const h = map.getContainer().clientHeight, phone = map.getContainer().clientWidth <= 720;
  map.flyTo({ center: siteOf(s, world).at, zoom: Math.max(map.getZoom(), 16), offset: [0, phone ? -h * 0.2 : 0], duration: 1100 });
}

/** Under WHAT NEEDS YOU: a quiet line per session that waits. */
export function CrewCalls({ feed, world, map }: { feed: CrewFeed; world: World; map: MLMap | null }) {
  const select = useUi((s) => s.select);
  if (feed.lost) return null; // old news: nobody knows whether they still wait
  const calls = (feed.crew?.sessions ?? NOBODY).filter(needsOwner);
  if (!calls.length) return null;
  return (
    <div className="calls" role="status">
      {calls.slice(0, MAX_LINES).map((s) => (
        <div key={s.ref} className="call">
          <button type="button" className="call-t" onClick={() => select({ kind: 'crew', id: s.ref })}>
            {crewName(s)}: {s.doing === 'question' ? 'Claude asked you something' : 'Claude is waiting for you'}
          </button>
          <button type="button" className="btn call-go" onClick={() => { select({ kind: 'crew', id: s.ref }); goTo(map, world, s); }}>Go there</button>
        </div>
      ))}
      {calls.length > MAX_LINES && <div className="call-more">and {calls.length - MAX_LINES} more on the map</div>}
    </div>
  );
}

/** The legend's own group: who is doing what, the sound toggle, and how to switch the crew on. */
export function CrewLegend({ feed, source }: { feed: CrewFeed; source: Source }) {
  const sound = useUi((s) => s.sound);
  const setSound = useUi((s) => s.setSound);
  const { crew, lost } = feed;
  const sessions = crew?.sessions ?? NOBODY;
  const note = source.mode === 'live' && !source.key ? null
    : lost ? `No news of the crew: ${lost}`
    : !crew ? 'Looking for the crew…'
    : source.mode === 'live' && !crew.wired ? 'Sessions are not connected yet: run node tools/live-wire.mjs'
    : !sessions.length ? 'Nobody is at work right now.' : null;
  return (
    <>
      <div className="legend-head crew-head">
        <span className="legend-k">CREW{sessions.length ? <span className="crew-n"> {sessions.length}</span> : null}</span>
        <button type="button" className="link" aria-pressed={sound} title="One short sound when a session starts to wait for you"
          onClick={() => { setSound(!sound); if (!sound) blip(); }}>Sound {sound ? 'on' : 'off'}</button>
      </div>
      {sessions.length > 0 && (
        <ul className={lost ? 'crew-states is-lost' : 'crew-states'}>
          {crewCounts(sessions).map(({ doing, n }) => (
            <li key={doing}>
              <span className="crew-ico" dangerouslySetInnerHTML={{ __html: crewSvg(doing, 24) }} />
              <span className="legend-name">{DOING_LABEL[doing]}</span>
              <span className="legend-n">{n}</span>
            </li>
          ))}
        </ul>
      )}
      {note && <div className="crew-note">{note}</div>}
    </>
  );
}

function Since({ iso }: { iso: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [iso]);
  return <>{elapsed(iso, now)}</>;
}

/** Approve and deny for one ask. Keyed by the ask, so a new one never shows an old one's result. */
function AskPanel({ ask, source, onSaid, demoAnswer }: { ask: NonNullable<Session['ask']>; source: Source; onSaid: (s: Said) => void; demoAnswer: CrewFeed['demoAnswer'] }) {
  const [busy, setBusy] = useState<Answer | null>(null);
  const answer = async (a: Answer) => {
    setBusy(a);
    const r = await sendAnswer(source, ask.ref, a);
    setBusy(null);
    onSaid(r);
    if (r.ok && source.mode === 'demo') demoAnswer(ask.ref, a);
  };
  return (
    <>
      <p className="ask-t">Wants to use <strong>{ask.tool}</strong></p>
      <p className="card-why">WorkspaceHQ shows you the exact command before anything runs.</p>
      <div className="card-actions">
        <button type="button" className="cta" disabled={!!busy} onClick={() => answer('approve')}>Review and approve</button>
        <button type="button" className="btn" disabled={!!busy} onClick={() => answer('deny')}>Deny</button>
      </div>
      {busy && <div className="card-msg" role="status">{busy === 'approve' ? 'Look at WorkspaceHQ: it is asking you in its own window.' : 'Telling Claude no…'}</div>}
    </>
  );
}

/** The card of one session. Stays open while the crew changes, and says so when the session has left. */
export function CrewCard({ feed, world, source, refId, map }: { feed: CrewFeed; world: World; source: Source; refId: string; map: MLMap | null }) {
  const select = useUi((s) => s.select);
  const live = feed.crew?.sessions.find((s) => s.ref === refId);
  const last = useRef<Session | undefined>(live);
  if (live) last.current = live;
  const [said, setSaid] = useState<{ ask: string; r: Said } | null>(null);
  const s = live ?? last.current;
  if (!s) return null;

  const gone = !live;
  const district = s.projectId ? world.districts.find((d) => d.projectIds.includes(s.projectId!)) : undefined;
  const ask = gone || feed.lost ? null : s.ask;
  // a result belongs to its ask: when the session asks something new, the old line goes
  const line = said && (!s.ask || s.ask.ref === said.ask) ? said.r : null;
  return (
    <section className="panel card" aria-label="Session">
      <button type="button" className="card-x" aria-label="Close" onClick={() => select(null)}>×</button>
      <div className="card-kind">CLAUDE SESSION</div>
      <div className="crew-card-top">
        <span className={gone || feed.lost ? 'crew-ico is-lost' : 'crew-ico'} dangerouslySetInnerHTML={{ __html: crewSvg(gone ? 'done' : s.doing, 52) }} />
        <div>
          <h2 className="card-t">{crewName(s)}</h2>
          <div className="card-where">{district?.name ?? (s.projectId ? 'Not on the map yet' : 'At HQ')}</div>
          {!gone && <button type="button" className="link" onClick={() => goTo(map, world, s)}>Go there</button>}
        </div>
      </div>
      <p className="crew-doing">{gone ? (feed.crew?.wired === false ? 'Out of sight: WorkspaceHQ has restarted.' : 'Finished. This session has left.') : DOING_WORDS[s.doing]}</p>
      {!gone && feed.lost && <p className="card-why">Last seen like this. {feed.lost}</p>}
      {!gone && (
        <dl className="card-facts">
          <div><dt>For</dt><dd><Since iso={s.since} /></dd></div>
          <div><dt>Last sign</dt><dd><Since iso={s.lastAt} /></dd></div>
          <div><dt>Helpers</dt><dd>{s.helpers}</dd></div>
        </dl>
      )}
      {ask
        ? <AskPanel key={ask.ref} ask={ask} source={source} demoAnswer={feed.demoAnswer} onSaid={(r) => setSaid({ ask: ask.ref, r })} />
        : !gone && s.doing === 'waiting' && !feed.lost && <p className="card-why">Answer this one in its terminal.</p>}
      {line && <div className="card-msg" role="status">{line.line}</div>}
    </section>
  );
}
