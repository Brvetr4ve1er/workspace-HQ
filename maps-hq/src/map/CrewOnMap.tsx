import { useEffect, useRef } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import type { Session } from '../world/crew';
import type { World } from '../world/model';
import { useUi } from '../ui/store';
import { attachCrew } from './crewMarkers';

const NOBODY: Session[] = [];

/** Puts the crew on a map that is ready, and keeps it current. Draws nothing itself. */
export function CrewOnMap({ map, world, sessions = NOBODY, lost }: { map: MLMap | null; world: World; sessions?: Session[]; lost: boolean }) {
  const select = useUi((s) => s.select);
  const selected = useUi((s) => (s.selected?.kind === 'crew' ? s.selected.id : null));
  const layer = useRef<ReturnType<typeof attachCrew> | null>(null);

  useEffect(() => {
    if (!map) return;
    const l = attachCrew(map, (ref) => select({ kind: 'crew', id: ref }));
    layer.current = l;
    return () => { layer.current = null; l.remove(); };
  }, [map, select]);

  useEffect(() => { layer.current?.update({ world, sessions, selected, lost }); }, [map, world, sessions, selected, lost]);
  return null;
}
