/**
 * The crew's own figure: a small hooded scribe with a lit visor, drawn for this map. One body, one pose and prop
 * per state. Inline SVG strings from fixed templates, like the markers: no user text ever goes into the markup.
 * The moving parts carry a class; every animation is in crew.css (transform and opacity only).
 */
import type { Doing } from '../world/crew';

const VOID = 'var(--void)', BRASS = 'var(--brass)', CYAN = 'var(--cyan)', ICE = 'var(--ice)', NAVY = '#17324F';

/** An arm or a leg: a brass stroke over a wider dark one, so it reads over any roof. */
const limb = (d: string, cls = '') =>
  `<g class="${cls}" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${d}" stroke="${VOID}" stroke-width="7"/><path d="${d}" stroke="${BRASS}" stroke-width="3.6"/></g>`;

const HOOD = 'M13.5 20 C12.5 10.5 17 5.5 27 2.5 C26.5 6 31.5 8 33.5 13 C35 16.5 34.8 18.5 34 21 C29 24.6 18.5 24.6 13.5 20 Z';
const head = (visor = `<rect class="c-visor" x="18.5" y="13" width="12.5" height="5.6" rx="2.8" fill="${CYAN}"/>`) =>
  `<g class="c-head"><path d="${HOOD}" fill="${VOID}" stroke="${VOID}" stroke-width="5" stroke-linejoin="round"/><path d="${HOOD}" fill="${NAVY}" stroke="${BRASS}" stroke-width="2.2" stroke-linejoin="round"/>${visor}</g>`;
const robe = (d = 'M18.5 23 H29.5 L34 42 H14 Z') =>
  `<path d="${d}" fill="${BRASS}" stroke="${VOID}" stroke-width="2.4" stroke-linejoin="round"/>`;
const SEAM = `<path d="M24 25 V41" stroke="${VOID}" stroke-width="1.4" opacity=".55"/>`;
const FOOT = `<ellipse cx="24" cy="43" rx="14" ry="3.6" fill="${VOID}" opacity=".7"/>`;

const POSES: Record<Doing, string> = {
  // an arm up and waving, a brass call sign beside the hood
  waiting: `<g class="c-hop">${robe()}${SEAM}${limb('M18.5 27 L13 34')}${limb('M29.5 27 L37 21 L39 11', 'c-wave')}${head()}</g>
    <g class="c-sign"><path d="M8 1 L16 9.5 L8 18 L0 9.5 Z" fill="${BRASS}" stroke="${VOID}" stroke-width="1.6"/><path d="M8 5 V10.4 M8 13.4 V13.8" stroke="${VOID}" stroke-width="2.6" stroke-linecap="round"/></g>`,
  // a speech bubble with a question mark
  question: `${robe()}${SEAM}${limb('M18.5 27 L13 33')}${limb('M29.5 27 L36 32')}${head()}
    <g class="c-sign"><g transform="translate(4.5 -3)"><path d="M32 0 H45 Q48 0 48 3 V14 Q48 17 45 17 H40 L35 22 L35.5 17 H32 Q29 17 29 14 V3 Q29 0 32 0 Z" fill="${ICE}" stroke="${VOID}" stroke-width="1.6" stroke-linejoin="round"/><path d="M35.2 6 C35.2 2.6 41.8 2.6 41.8 6 C41.8 8.4 38.5 8.2 38.5 10.4 M38.5 13.4 V13.6" fill="none" stroke="${VOID}" stroke-width="2.4" stroke-linecap="round"/></g></g>`,
  // hand on the chin, a thought rising in three beads
  thinking: `${robe()}${SEAM}${limb('M18.5 27 L13 33')}${head()}${limb('M29.5 28 L35 31 L31 23')}
    <g fill="${ICE}" stroke="${VOID}" stroke-width="1.4"><circle class="c-bead b1" cx="38" cy="14" r="2.8"/><circle class="c-bead b2" cx="43" cy="6.5" r="4.6"/><circle class="c-bead b3" cx="35.5" cy="1" r="2.8"/></g>`,
  // an open book in front, a page turning
  reading: `${robe()}<g class="c-nod">${head(`<rect x="18.5" y="15.4" width="12.5" height="4.4" rx="2.2" fill="${CYAN}"/>`)}</g>
    <path d="M24 30 C19 26.5 13 26 8 27.4 V39.4 C13 38 19 38.6 24 42 C29 38.6 35 38 40 39.4 V27.4 C35 26 29 26.5 24 30 Z" fill="${ICE}" stroke="${VOID}" stroke-width="2.2" stroke-linejoin="round"/>
    <path class="c-page" d="M24 30 C29 26.5 35 26 40 27.4 V39.4 C35 38 29 38.6 24 42 Z" fill="#C9D8E8" stroke="${VOID}" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M24 30 V42" stroke="${VOID}" stroke-width="2"/>`,
  // behind a desk with a lit screen, hands going
  typing: `${robe('M18.5 22 H29.5 L33 34 H15 Z')}${head()}
    <rect x="13" y="24" width="22" height="13" rx="2" fill="${VOID}" stroke="${CYAN}" stroke-width="2"/>
    <g stroke="${CYAN}" stroke-width="2" stroke-linecap="round"><path class="c-line l1" d="M17 28.4 H29"/><path class="c-line l2" d="M17 32.6 H25"/></g>
    <path d="M4 39.4 H44" stroke="${VOID}" stroke-width="6.4" stroke-linecap="round"/><path d="M4 39.4 H44" stroke="var(--brass-dim)" stroke-width="3.4" stroke-linecap="round"/>
    <g fill="${BRASS}" stroke="${VOID}" stroke-width="1.6"><circle class="c-tap t1" cx="8.5" cy="35.4" r="3.4"/><circle class="c-tap t2" cx="39.5" cy="35.4" r="3.4"/></g>`,
  // a real run: legs going, the air behind
  running: `<g stroke="${CYAN}" stroke-width="2.4" stroke-linecap="round"><path class="c-wind w1" d="M1 20 H9"/><path class="c-wind w2" d="M0 28 H7"/><path class="c-wind w3" d="M2 36 H9"/></g>
    <g class="c-lean">${limb('M22 32 L20 43', 'c-leg g1')}${limb('M26 32 L28 43', 'c-leg g2')}${limb('M19 26 L13 30', 'c-swing s1')}${robe('M18.5 22 H29.5 L32 35 H16 Z')}${limb('M29 26 L36 29', 'c-swing s2')}${head()}</g>`,
  // a flask held up, bubbling
  testing: `${robe()}${SEAM}${limb('M18.5 27 L13 33')}${limb('M29.5 27 L36 25')}${head()}
    <g class="c-flask"><path d="M37.5 8 H44.5 M39 8 V15 L34 25.5 Q33.4 28 36 28 H46 Q48.6 28 48 25.5 L43 15 V8" fill="${VOID}" stroke="${VOID}" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round"/><path d="M37.4 19.6 H44.6 L47 25 Q47.4 27 46 27 H36 Q34.6 27 35 25 Z" fill="${CYAN}"/><path d="M37.5 8 H44.5 M39 8 V15 L34 25.5 Q33.4 28 36 28 H46 Q48.6 28 48 25.5 L43 15 V8" fill="none" stroke="${ICE}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></g>
    <g fill="${CYAN}" stroke="${VOID}" stroke-width=".8"><circle class="c-bub u1" cx="39.5" cy="7" r="2"/><circle class="c-bub u2" cx="43" cy="7" r="1.6"/></g>`,
  // a flag planted
  done: `${robe()}${SEAM}${limb('M18.5 27 L13 33')}<path d="M38 4 V43" stroke="${VOID}" stroke-width="5" stroke-linecap="round"/><path d="M38 4 V43" stroke="${ICE}" stroke-width="2.2" stroke-linecap="round"/>
    ${limb('M29.5 27 L37 28')}${head()}<g class="c-flag"><path d="M38 3 H52 L48.5 8.5 L52 14 H38 Z" fill="var(--jade)" stroke="${VOID}" stroke-width="1.6" stroke-linejoin="round"/><path d="M40.6 8.4 L43 10.8 L47 5.8" fill="none" stroke="${VOID}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`,
  // sat down, visor out, asleep
  quiet: `<g opacity=".82"><path d="M14 30 H33 Q40 34 40 42 H8 Q8 34 14 30 Z" fill="var(--brass-dim)" stroke="${VOID}" stroke-width="2.4" stroke-linejoin="round"/><g class="c-breathe"><g transform="translate(-1 11)">${head(`<path d="M19.5 16.6 H30" stroke="var(--ice-dim)" stroke-width="2.2" stroke-linecap="round"/>`)}</g></g></g>
    <g fill="none" stroke="${ICE}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path class="c-z z1" d="M37 12 H42 L37 18 H42"/><path class="c-z z2" d="M42 2 H47.4 L42 8.6 H47.4"/></g>`,
};

/** `size` is the height in pixels. The box is wider than the figure so a flag or a flask never gets cut. */
export function crewSvg(doing: Doing, size = 38): string {
  return `<svg class="crew-svg d-${doing}" viewBox="-2 -2 52 50" width="${Math.round((size * 52) / 50)}" height="${size}" aria-hidden="true">${doing === 'running' ? '' : FOOT}${POSES[doing]}</svg>`;
}
