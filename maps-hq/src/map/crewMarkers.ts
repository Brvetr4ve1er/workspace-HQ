/**
 * The crew on the map. Kept apart from MapView's markers on purpose: a crew event touches only the characters it is
 * about. A figure is redrawn only when its state changes, so nobody's animation restarts because somebody else moved.
 */
import { Marker, type GeoJSONSource, type Map as MLMap } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { crewName, DOING_LABEL, groupBoxes, litSites, needsOwner, placeCrew, spread, type Doing, type Session, type Spot } from '../world/crew';
import type { Pt } from '../world/geo';
import type { World } from '../world/model';
import { crewSvg } from './crewSprites';

type Figure = { marker: Marker; root: HTMLButtonElement; body: HTMLSpanElement; art: HTMLSpanElement; help: HTMLSpanElement; doing: Doing | null; helpers: number; put: string };
export type CrewView = { world: World; sessions: Session[]; selected: string | null; lost: boolean };

const LIT = 'crew-lit';
const setText = (el: HTMLElement, attr: 'title' | 'aria-label', v: string) => { if (el.getAttribute(attr) !== v) el.setAttribute(attr, v); };

/** The building of somebody who waits, a hand larger than itself so its light covers the walls. */
function litGeo(sites: { at: Pt; ring: Pt[] | null; height: number }[]): FeatureCollection {
  const grow = (at: Pt, [x, y]: Pt): Pt => [at[0] + (x - at[0]) * 1.05, at[1] + (y - at[1]) * 1.05];
  return {
    type: 'FeatureCollection',
    features: sites.filter((s) => s.ring).map((s) => ({
      type: 'Feature', properties: { height: s.height + 1 }, geometry: { type: 'Polygon', coordinates: [s.ring!.map((p) => grow(s.at, p))] },
    })),
  };
}

export function attachCrew(map: MLMap, onPick: (ref: string) => void) {
  const figures = new Map<string, Figure>();
  const rings = new Map<string, Marker>();
  let litKey = '';
  let spots: Spot[] = [];

  // neighbours step aside on the screen; worked out again whenever the camera comes to rest
  const settle = () => {
    const aside = spread(groupBoxes(spots, (at) => map.project(at)));
    for (const s of spots) {
      const el = figures.get(s.session.ref)?.body;
      const t = `translateX(${aside.get(s.site) ?? 0}px)`;
      if (el && el.style.transform !== t) el.style.transform = t;
    }
  };
  map.on('moveend', settle);

  map.addSource(LIT, { type: 'geojson', data: litGeo([]) });
  map.addLayer({ id: LIT, type: 'fill-extrusion', source: LIT, paint: {
    'fill-extrusion-color': '#FFE7A8', 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': 0.72 } });

  const make = (ref: string): Figure => {
    const root = document.createElement('button');
    root.type = 'button';
    root.className = 'crew';
    const body = document.createElement('span'); body.className = 'crew-body';
    const art = document.createElement('span'); art.className = 'crew-art';
    const help = document.createElement('span'); help.className = 'crew-help'; help.hidden = true;
    body.append(art, help);
    root.append(body);
    root.addEventListener('click', (e) => { e.stopPropagation(); onPick(ref); });
    return { marker: new Marker({ element: root, anchor: 'top' }), root, body, art, help, doing: null, helpers: 0, put: '' };
  };

  return {
    update({ world, sessions, selected, lost }: CrewView) {
      const here = new Set(sessions.map((s) => s.ref));
      for (const [ref, f] of figures) if (!here.has(ref)) { f.marker.remove(); figures.delete(ref); }

      spots = placeCrew(sessions, world);
      for (const { session: s, at, dx, dy } of spots) {
        let f = figures.get(s.ref);
        const isNew = !f;
        if (!f) { f = make(s.ref); figures.set(s.ref, f); }
        const put = `${at[0]},${at[1]},${dx},${dy}`;
        if (put !== f.put) { f.put = put; f.marker.setOffset([dx, dy]).setLngLat(at); }
        if (isNew) f.marker.addTo(map);
        if (f.doing !== s.doing) {
          f.doing = s.doing;
          f.art.innerHTML = crewSvg(s.doing);
          f.root.classList.toggle('is-calling', needsOwner(s));
        }
        if (f.helpers !== s.helpers) {
          f.helpers = s.helpers;
          f.help.hidden = s.helpers === 0;
          const dots = Array.from({ length: Math.min(3, s.helpers) }, () => document.createElement('i'));
          f.help.replaceChildren(...dots, document.createTextNode(String(s.helpers)));
        }
        f.root.classList.toggle('is-sel', selected === s.ref);
        f.root.classList.toggle('is-lost', lost);
        const label = `Claude, ${crewName(s)}: ${DOING_LABEL[s.doing]}${s.helpers ? `, ${s.helpers} ${s.helpers === 1 ? 'helper' : 'helpers'}` : ''}`;
        setText(f.root, 'title', label);
        setText(f.root, 'aria-label', label);
      }

      settle();

      const lit = lost ? [] : litSites(sessions, world);
      const key = JSON.stringify(lit.map((s) => [s.id, s.at, s.height]));
      if (key === litKey) return;
      litKey = key;
      (map.getSource(LIT) as GeoJSONSource | undefined)?.setData(litGeo(lit));
      for (const [id, m] of rings) if (!lit.some((s) => s.id === id)) { m.remove(); rings.delete(id); }
      for (const s of lit) {
        const have = rings.get(s.id);
        if (have) { have.setLngLat(s.at); continue; }
        const el = document.createElement('div');
        el.className = 'crew-ring';
        el.append(document.createElement('i'), document.createElement('i'));
        rings.set(s.id, new Marker({ element: el, anchor: 'center', pitchAlignment: 'map', rotationAlignment: 'map' }).setLngLat(s.at).addTo(map));
      }
    },
    remove() {
      map.off('moveend', settle);
      for (const f of figures.values()) f.marker.remove();
      for (const m of rings.values()) m.remove();
      figures.clear(); rings.clear();
      try { map.removeLayer(LIT); map.removeSource(LIT); } catch { /* the map itself is already gone */ }
    },
  };
}
