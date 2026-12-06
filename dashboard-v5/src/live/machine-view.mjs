// System › Machine, what can be acted on — pure. Turns the pc-health report (and, when held, the live reading from hq.machineLive) into
// the rows the screen leads with, a collapsed "Readings" list, and an age for every figure ("measured 3 h ago, during a scan" or "live").
// No I/O, no Date.now(): the caller passes `now`. Old sidecars without `kind` / the new detail fields still shape (missing = absent).
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const arr = (x) => (Array.isArray(x) ? x : []);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export const LEAD_ORDER = ['restart', 'ram', 'disk', 'gpu', 'battery', 'startup', 'temp', 'updates'];
const READING_IDS = new Set(['cpu', 'network']);
const TONE = { grace: 'ok', ember: 'warn', blood: 'bad' };
export const LIVE_NOW_MS = 2 * 60e3;   // a live reading this young reads "live"

/** "5 min", "3 h", "2 days" from a span in ms (never "0": under a minute is "under a minute"). */
export function spanText(ms) {
  const m = Math.floor(Math.max(0, ms) / 60e3);
  if (m < 1) return 'under a minute';
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  if (h < 48) return h + ' h';
  return Math.floor(h / 24) + ' days';
}
/** The age line of a scan figure: "measured 3 h ago, during a scan"; unknown stamp says so. `at` is the zone-less local stamp from the report. */
export function scanAge(at, now) {
  const t = typeof at === 'string' ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) return 'measured at an unknown time, during a scan';
  return 'measured ' + (now - t < 60e3 ? 'just now' : spanText(now - t) + ' ago') + ', during a scan';
}
/** The age line of a live figure: "live" when young, else "live reading 9 min ago". */
export function liveAge(at, now) {
  const t = typeof at === 'string' ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) return 'live reading';
  return now - t <= LIVE_NOW_MS ? 'live' : 'live reading ' + spanText(now - t) + ' ago';
}

const valueText = (o) => (o.value == null ? '—' : String(o.value) + (o.unit ? ' ' + o.unit : ''));
const kindOf = (o) => (o.kind === 'reading' || o.kind === 'issue' ? o.kind : READING_IDS.has(o.id) ? 'reading' : 'issue');

function memoryTone(s) {
  const a = num(s.availMB), c = num(s.commitPct);
  if ((a !== null && a < 1024) || (c !== null && c > 90)) return 'bad';
  if ((a !== null && a < 2048) || (c !== null && c > 80)) return 'warn';
  return 'ok';
}

/**
 * machineView({ pcHealth, live, now }) →
 *   { lead: [{ id, label, value, line, tone, age, live }], readings: [{ k, v, age }], startupOff: [name], unreadable: [text], scanAge, hasLive }
 * `live` is a sample { at, availMB, commitPct, totalMB, uptimeHrs, rebootPending, gpuTempC } or null; it overlays memory, restart and GPU temperature only.
 */
export function machineView({ pcHealth, live, now }) {
  const ph = isObj(pcHealth) ? pcHealth : {}, d = isObj(ph.detail) ? ph.detail : {};
  const organs = arr(ph.organs).filter(isObj);
  const sAge = scanAge(ph.scanned_at, now);
  const L = isObj(live) && num(live.availMB) !== null ? live : null;
  const lead = [], readings = [];
  const byId = new Map(organs.map((o) => [String(o.id), o]));
  const ids = [...LEAD_ORDER.filter((id) => byId.has(id)), ...organs.map((o) => String(o.id)).filter((id) => !LEAD_ORDER.includes(id) && kindOf(byId.get(id)) === 'issue')];
  for (const id of ids) {
    const o = byId.get(id);
    if (!o || kindOf(o) !== 'issue') continue;
    const row = { id, label: String(o.label || id), value: valueText(o), line: String(o.diagnosis || ''), tone: TONE[o.status] || 'off', age: sAge, live: false };
    if (L && id === 'ram') {
      const total = num(L.totalMB) || (num(d.memory && d.memory.totalGB) ? d.memory.totalGB * 1024 : null);
      const avail = L.availMB;
      const pct = total ? Math.max(0, Math.min(100, Math.round((1 - avail / total) * 100))) : null;
      row.value = pct === null ? '—' : pct + '% in use';
      row.line = (Math.round((avail / 1024) * 10) / 10) + ' GB available' + (total ? ' of ' + Math.round(total / 1024) + ' GB' : '') + (num(L.commitPct) !== null ? ' · commit charge ' + L.commitPct + '%' : '') + '.';
      row.tone = memoryTone(L); row.age = liveAge(L.at, now); row.live = true;
    } else if (L && id === 'restart' && typeof L.rebootPending === 'boolean') {
      const days = num(L.uptimeHrs) === null ? null : Math.floor(L.uptimeHrs / 24);
      row.value = days === null ? '—' : days + ' days up';
      row.line = (L.rebootPending ? 'A restart is pending to finish installing updates' : 'No restart pending') + (days === null ? '.' : ' · up ' + days + ' days.');
      row.tone = L.rebootPending ? 'warn' : 'ok'; row.age = liveAge(L.at, now); row.live = true;
    } else if (L && id === 'gpu' && num(L.gpuTempC) !== null) {
      const t = L.gpuTempC, peak = isObj(d.gpuPeak) && num(d.gpuPeak.c) !== null ? d.gpuPeak : null;
      row.value = t + ' °C';
      row.line = t + ' °C now' + (peak && peak.c > t ? ' · hottest this week ' + peak.c + ' °C on ' + String(peak.at || '').slice(0, 10) : '') + '.';
      row.tone = t >= 90 ? 'bad' : t >= 80 ? 'warn' : 'ok'; row.age = liveAge(L.at, now); row.live = true;
    }
    lead.push(row);
  }
  // the collapsed list: CPU load, network ping, graphics memory (numbers to look at, never graded)
  for (const o of organs) if (kindOf(o) === 'reading') readings.push({ k: String(o.label || o.id), v: valueText(o) + (o.id === 'cpu' ? ' when the scan looked' : ''), age: sAge });
  const host = isObj(ph.host) ? ph.host : {};
  const vram = num(host.vramGB);
  if (vram !== null && vram > 0) readings.push({ k: 'Graphics memory', v: vram + ' GB', age: sAge });
  return {
    lead, readings,
    startupOff: arr(isObj(d.startup) ? d.startup.disabled : []).map(String).filter(Boolean),
    unreadable: arr(d.unreadable).map(String).filter(Boolean),
    scanAge: sAge, hasLive: !!L,
  };
}

/** The Status rail's machine line: the live reading when held and recent (20 min), else null so the caller keeps its own text. */
export function railLine(live, now) {
  const L = isObj(live) && num(live.availMB) !== null ? live : null;
  if (!L) return null;
  const t = Date.parse(L.at);
  if (!Number.isFinite(t) || now - t > 20 * 60e3) return null;
  const total = num(L.totalMB);
  const pct = total ? Math.max(0, Math.min(100, Math.round((1 - L.availMB / total) * 100))) : null;
  return (pct === null ? 'Memory' : 'Memory ' + pct + '% in use') + ' · ' + (Math.round((L.availMB / 1024) * 10) / 10) + ' GB available · live' + (L.rebootPending === true ? ' · restart pending' : '');
}
