/** The pure half of the Google 3D layer: key check, credits, error words. Tested without a GPU. */
export const GOOGLE_ROOT = 'https://tile.googleapis.com/v1/3dtiles/root.json';

const env = import.meta.env as Record<string, string | undefined>;

/** A Maps Platform browser key: letters, digits, dash and underscore, nothing else reaches a header. */
export function googleKey(e: Record<string, string | undefined> = env): string | null {
  const k = (e.VITE_GOOGLE_MAPS_KEY ?? '').trim();
  return /^[\w-]{20,80}$/.test(k) ? k : null;
}

/** Credits arrive per tile as "Google; Airbus; Landsat / Copernicus". Show the most frequent first, as Google asks. */
export function rankCredits(counts: Map<string, number>): string[] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}
export function addCredits(counts: Map<string, number>, copyright: unknown): boolean {
  if (typeof copyright !== 'string') return false;
  let changed = false;
  for (const raw of copyright.split(';')) {
    const c = raw.trim().slice(0, 60);
    if (!c) continue;
    changed ||= !counts.has(c);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return changed;
}

/** Why the tiles did not come, in words the owner can act on. */
export function explainError(err: unknown): string {
  const m = String((err as { message?: string })?.message ?? err ?? '');
  if (/\b403\b/.test(m)) return 'Google refused the key: turn on the Map Tiles API for it, and allow http://127.0.0.1:47821/* as a website.';
  if (/\b429\b/.test(m)) return 'Google says the daily tile quota is used up.';
  if (/\b400\b/.test(m)) return 'Google did not accept the request: check the key was copied whole.';
  return 'Google 3D tiles could not load (offline, or blocked).';
}
