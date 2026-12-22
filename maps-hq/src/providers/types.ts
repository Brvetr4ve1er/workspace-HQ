/** What GET /world/providers says: the basemap in use and only what it needs (mirror of clientView in dashboard/world-providers.js). */
export type BasemapId = 'openfreemap' | 'google-satellite' | 'google-hybrid' | 'google-roadmap' | 'google-3d' | 'maptiler' | 'protomaps' | 'pmtiles' | 'custom' | 'none';
export type Ground = 'city' | 'real';

export type Provider = {
  basemap: BasemapId; label: string; ground: Ground; missing: string | null;
  /** real ground only: buildings read live from Overture when no copy is saved, and relief from the open terrain tiles */
  live?: boolean; terrain?: boolean;
  key?: string; url?: string; custom?: { kind: 'style' | 'raster'; url: string; attribution: string };
};
