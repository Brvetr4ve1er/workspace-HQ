import { useEffect, useState } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import { googleCopyright, type GoogleSession } from './google';

/** "Google Maps" and the copyright line for the view: Google requires both wherever its tiles show. */
export function GoogleCredit({ session, map }: { session: GoogleSession; map: MLMap | null }) {
  const [line, setLine] = useState('');
  useEffect(() => {
    if (!map) return;
    let timer = 0, n = 0;
    const read = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const mine = ++n;
        const b = map.getBounds();
        const c = await googleCopyright(session, { zoom: map.getZoom(), north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() });
        if (c && mine === n) setLine(c);
      }, 600);
    };
    read();
    map.on('moveend', read);
    return () => { n = -1; window.clearTimeout(timer); map.off('moveend', read); };
  }, [map, session]);
  return <div className="google-credit"><strong translate="no">Google Maps</strong> {line}</div>;
}
