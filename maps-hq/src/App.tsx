import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import { MapView } from './map/MapView';
import { Radar } from './hud/Radar';
import { CrewCalls, CrewCard, CrewLegend, CrewSound } from './hud/Crew';
import { CrewOnMap } from './map/CrewOnMap';
import { litSites } from './world/crew';
import { useCrew } from './world/useCrew';
import { RankHud, BriefBoard, Legend, SelectionCard } from './hud/Hud';
import { buildWorld, filterJobs } from './world/model';
import { detectSource, loadBuildings, loadWorld } from './world/source';
import { seatRepos, type Footprints } from './world/real';
import type { WorldState } from './world/types';
import { useUi, selectionFromHash } from './ui/store';
import { loadProvider } from './providers/load';
import { resolveBasemap, type Basemap } from './providers/basemaps';
import { emptyStyle } from './map/style';
import { GoogleCredit } from './providers/GoogleCredit';
import type { Provider } from './providers/types';

const POLL_MS = 60_000;

export default function App() {
  const source = useMemo(() => detectSource(), []);
  const [state, setState] = useState<WorldState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [map, setMap] = useState<MLMap | null>(null);
  const [base, setBase] = useState<{ provider: Provider; basemap: Basemap } | null>(null);
  const [baseError, setBaseError] = useState<string | null>(null);
  const [footprints, setFootprints] = useState<Footprints | null>(null);
  const hidden = useUi((s) => s.hidden);
  const query = useUi((s) => s.query);
  const select = useUi((s) => s.select);
  const selected = useUi((s) => s.selected);
  const [reads, setReads] = useState(0); // goes up when the owner acted from a card: read the world again now
  const reload = useCallback(() => setReads((n) => n + 1), []);
  const feed = useCrew(source);

  // Load now, then once a minute and whenever the tab comes back.
  useEffect(() => {
    let off = false;
    const load = async () => {
      const r = await loadWorld(source);
      if (off) return;
      if (r.ok) { setError(r.world ? null : r.reason ?? 'No world yet.'); if (r.world) setState(r.world); }
      else setError(r.error);
    };
    load();
    const t = setInterval(load, POLL_MS);
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { off = true; clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [source, reads]);

  // The basemap plug, once per page load, as soon as HQ is known. Real buildings only on real ground.
  const hasState = state !== null;
  useEffect(() => {
    if (!state) return;
    let off = false;
    (async () => {
      const { provider, error: cfgError } = await loadProvider(source);
      const { error: plugError, ...basemap } = await resolveBasemap(provider, buildWorld(state).hq);
      if (off) return;
      // a plug that failed leaves an empty field: draw the city's own ground so the map still reads
      setBase({ provider: plugError ? { ...provider, ground: 'city' } : provider, basemap });
      setBaseError(cfgError ?? plugError);
      // Google's 3D city already has its own buildings, so the footprints only seat the repos there
      if (!plugError && provider.ground === 'real') { const f = await loadBuildings(source, buildWorld(state).hq, !!provider.live && !basemap.google3d); if (!off) setFootprints(f); }
    })();
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, hasState]);

  // On a phone the legend starts folded so the city shows first.
  useEffect(() => {
    try { if (window.matchMedia('(max-width: 720px)').matches) useUi.getState().setLegendOpen(false); } catch { /* no matchMedia */ }
  }, []);

  // Permalinks: #job=<id> or #b=<project>.
  useEffect(() => {
    const apply = () => { const s = selectionFromHash(window.location.hash); if (s) select(s); };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, [select]);

  const { world, backdrop } = useMemo(() => {
    const w = state ? buildWorld(state) : null;
    if (!w || !footprints || base?.provider.ground !== 'real') return { world: w, backdrop: null };
    const seated = seatRepos(w, footprints);
    return base.basemap.google3d ? { ...seated, backdrop: null } : seated;
  }, [state, footprints, base]);
  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);
  const jobs = useMemo(() => (world ? filterJobs(world, hiddenSet, query) : []), [world, hiddenSet, query]);

  const calls = useMemo(() => (world && feed.crew && !feed.lost ? litSites(feed.crew.sessions, world) : []), [world, feed.crew, feed.lost]);

  if (!world || !base) {
    return (
      <div className="app boot">
        <div className="panel boot-card">
          <div className="brand">MAPS<span>HQ</span></div>
          <p>{error ?? 'Loading the city…'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <MapView key={base.basemap.google3d ? 'photo' : 'map'} world={world} jobs={jobs} basemap={base.basemap} ground={base.provider.ground} terrain={base.provider.ground === 'real' && !!base.provider.terrain} backdrop={backdrop} onMap={setMap}
        onNo3D={(msg) => { setBase({ provider: { ...base.provider, ground: 'city' }, basemap: { style: emptyStyle() } }); setBaseError(`${msg} Showing the drawn city meanwhile.`); }}
        onTileError={(s) => setBaseError(`${base.provider.label}: ${s === 429 ? 'today\'s quota is used up' : 'tiles were refused, check the key and its limits'} (${s})`)} />
      <header className="top">
        <div className="brand">MAPS<span>HQ</span></div>
        <RankHud world={world} source={source} />
      </header>
      <CrewOnMap map={map} world={world} sessions={feed.crew?.sessions} lost={!!feed.lost} />
      <CrewSound sessions={feed.crew?.sessions} />
      <Legend world={world}><CrewLegend feed={feed} source={source} /></Legend>
      <Radar jobs={jobs} map={map} calls={calls} />
      <div className="side">
        <BriefBoard world={world} calls={calls.length}><CrewCalls feed={feed} world={world} map={map} /></BriefBoard>
        {selected?.kind === 'crew'
          ? <CrewCard key={selected.id} feed={feed} world={world} source={source} refId={selected.id} map={map} />
          : selected && <SelectionCard key={`${selected.kind}:${selected.id}`} world={world} source={source} selected={selected} onActed={reload} />}
      </div>
      {base.basemap.google && <GoogleCredit session={base.basemap.google} map={map} />}
      {!error && baseError && <div className="panel banner" role="status">{baseError}</div>}
      {error && <div className="panel banner" role="status">{error} Showing the last city read.</div>}
      <footer className="hint">Surface · ops{source.mode === 'demo' ? ' · demo data' : ''} · tiles: {base.provider.label}{backdrop ? ' · real buildings, heights mostly estimated' : ''}</footer>
    </div>
  );
}
