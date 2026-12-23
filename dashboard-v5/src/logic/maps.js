// MAPS HQ from the app (sidebar row, narrow More sheet, Ctrl+K). Main owns the window and the build (dashboard/world-window.js, hq:world:open) and
// writes the usage mark; this only forwards the click. While the map is being built the map window itself says so.
// Component.prototype mixin (src/app.js): same `this` as the class methods.
export const MAPS_OFF = 'MAPS HQ needs the desktop app';
export const MAPS_FAILED = 'MAPS HQ did not open. Restart WorkspaceHQ and try again.';

export const mapsLogic = {
  async openMaps() {
    this.setState({ moreOpen: false });
    const api = this.hq && this.hq.world;
    if (!api || typeof api.open !== 'function') { this.toast('error', MAPS_OFF); return false; }
    let r;
    try { r = await api.open(); } catch { r = null; }
    if (r && (r.state === 'opened' || r.state === 'building')) return true;
    this.toast('error', MAPS_FAILED);
    return false;
  },
};
