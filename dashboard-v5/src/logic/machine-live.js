// System › Machine › the live reading — the renderer side. Main owns the probe (dashboard/machine-live.js → hq:machine-live:read: one cheap
// call, no folder sizing, reused for 60 s); this mixin only asks and holds the last answer. It never writes anything.
// Component.prototype mixin (src/app.js): same `this` as the class methods.
//
// State is ONE object, `mlv` (a missing `mlv` reads as the initial one): { sample: null | { at, availMB, commitPct, totalMB, uptimeHrs, rebootPending, gpuTempC },
//   error: main's own words for the last failed read (the last sample stays), loaded, busy }.
// Reads happen when System › Machine OPENS or Home opens (the Status rail's machine line uses it): once per arrival, deferred so no state is set
// while rendering, never at boot, never while another screen is open; and once more, forced, after a Re-examine finishes.
export const mlvInit = () => ({ sample: null, error: '', loaded: false, busy: false });

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const msg = (e) => String((e && e.message) || e || 'unknown problem').slice(0, 200);

export const machineLiveLogic = {
  mlvCan() {
    const api = this.hq && this.hq.machineLive;
    return !!(api && typeof api.read === 'function');
  },
  mlvState() { return (this.state && this.state.mlv) || mlvInit(); },
  _mlvPatch(p) { this.setState({ mlv: { ...this.mlvState(), ...p } }); },

  /** Called from the render values while System › Machine or Home is open: one read per arrival. */
  mlvEnsure() {
    if (this._mlvAsked) return;
    this._mlvAsked = true;
    setTimeout(() => this.mlvLoad(false), 0);   // never set state while rendering
  },
  /** Neither screen is open: the next arrival reads again. */
  mlvRearm() { this._mlvAsked = false; this._mlvExam = false; },
  /** Called every render with whether Re-examine is running: when it finishes, one forced read follows. */
  mlvWatch(examining) {
    const was = this._mlvExam === true;
    this._mlvExam = !!examining;
    if (was && !examining) setTimeout(() => this.mlvLoad(true), 0);
  },

  async mlvLoad(force) {
    if (!this.mlvCan()) return false;
    if (this._mlvReading) return false;   // one read at a time
    this._mlvReading = true;
    this._mlvPatch({ busy: true });
    let r;
    try { r = await this.hq.machineLive.read(force === true); } catch (e) { r = { error: msg(e) }; }
    this._mlvReading = false;
    const held = isObj(r) && isObj(r.sample) ? r.sample : null;
    const error = !isObj(r) ? 'no answer' : typeof r.error === 'string' ? r.error.slice(0, 200) : '';
    this._mlvPatch({ busy: false, loaded: true, error, ...(held ? { sample: held } : {}) });
    return !error;
  },
};
