// Screen time, said with its real age (batch 12). PURE: the clock is passed in. Used by the Status rail and the Life > Screen time page.
//
// screenTime({ browser, browserNow, now }) -> {
//   captured,     the latest scan has a browser block that is not marked captured:false
//   lastSignalMs, the newest sign of life from the extension (the scan's lastSignalAt, or its `updated` on a scan from before that field,
//                 or the live tab as it was last sent), never later than now; null when there is none
//   dark,         captured and the newest known sign of life is more than a day old (no known sign of life is not dark)
//   sinceLabel,   'Dec 5' (local date of lastSignalMs) or ''
//   liveDomain,   the live tab's domain ONLY while it was sent within 10 minutes, else ''
//   windowLabel,  'Dec 3 - Dec 5' / 'Dec 5' from the real first event and last sign of life; 'last 3 days' when the scan carries no timestamps (older scans)
//   railSub       the rail's second line
// }
// A live tab is stamped with the START of the visit and carries focus_ms = (sent time - start), so it was sent at ts + focus_ms.
import { fmtD } from '../live/adapter.mjs';

export const LIVE_MS = 10 * 60 * 1000;
export const DARK_MS = 24 * 60 * 60 * 1000;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const ms = (t) => { const n = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(n) ? n : null; };

export function liveSentAt(browserNow) {
  if (!isObj(browserNow)) return null;
  const ts = Number(browserNow.ts);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  return ts + (Math.max(0, Number(browserNow.focus_ms)) || 0);
}

export function screenTime({ browser, browserNow, now }) {
  const b = isObj(browser) ? browser : {};
  const t = Number.isFinite(now) ? now : Date.now();
  const sent = liveSentAt(browserNow);
  const scanSeen = ms(b.lastSignalAt) ?? ms(b.updated);
  const cands = [scanSeen, sent].filter((x) => x !== null).map((x) => Math.min(x, t));
  const lastSignalMs = cands.length ? Math.max(...cands) : null;
  // a block is captured unless it says otherwise (older scans and fixtures carry no flag); the collector writes captured:false when the extension never reported
  const captured = isObj(browser) && b.captured !== false;
  // dark only when a sign of life IS known and is old: no timestamp at all means "we cannot say", which keeps the old wording
  const dark = captured && lastSignalMs !== null && t - lastSignalMs > DARK_MS;
  const sinceLabel = lastSignalMs === null ? '' : fmtD(new Date(lastSignalMs));
  const liveDomain = isObj(browserNow) && browserNow.domain && sent !== null && t - Math.min(sent, t) <= LIVE_MS ? String(browserNow.domain) : '';
  const first = ms(b.firstEventAt), last = ms(b.lastSignalAt);
  let windowLabel = 'last 3 days';
  if (first !== null && last !== null && last >= first) {
    const a = fmtD(new Date(first)), z = fmtD(new Date(last));
    windowLabel = a === z ? a : a + ' - ' + z;
  }
  const railSub = !captured
    ? 'connect the browser extension'
    : dark ? 'No browser data since ' + (sinceLabel || 'an unknown date')
      : 'browser focus \u00b7 ' + windowLabel + (liveDomain ? ' \u00b7 now: ' + liveDomain : '');
  return { captured, lastSignalMs, dark, sinceLabel, liveDomain, windowLabel, railSub };
}
