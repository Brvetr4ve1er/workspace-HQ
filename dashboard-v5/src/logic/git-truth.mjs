// Batch 12: the git numbers a project page shows beyond the plain counts. Pure.
// `p` is an adapter project (toProject); every input may be null (an older scan).

const DAY = 86400000;

// "as of fetch N days ago" when the remote refs are older than 2 days, "never fetched" when
// the repo has a remote that was never fetched. No fetch is ever run, so ahead/behind are
// only as fresh as this. nowMs = null (a past snapshot) says nothing.
export function fetchNote(p, nowMs) {
  if (!p || !p.hasGit || p.remote === 'none' || !Number.isFinite(nowMs)) return '';
  if (!p.fetchedAt) return p.fetchedAt === null && p.unpushedAll == null ? '' : 'never fetched';
  const t = Date.parse(p.fetchedAt);
  if (!Number.isFinite(t)) return '';
  const days = Math.floor((nowMs - t) / DAY);
  return days > 2 ? 'as of fetch ' + days + ' days ago' : '';
}

// Extra rows for the Git card; none for an old scan, so its page is unchanged.
export function gitTruthRows(p, nowMs) {
  const rows = [];
  if (!p || !p.hasGit) return rows;
  if (p.unpushedAll != null && p.remote !== 'none') rows.push(['Not on any remote', p.unpushedAll + (p.unpushedAll === 1 ? ' commit' : ' commits') + ' (every branch)', p.unpushedAll ? 'var(--orange)' : 'var(--green)']);
  if (p.aheadOfCanonical != null && p.branch !== p.canonical) rows.push(['Ahead of ' + p.canonical, p.aheadOfCanonical + (p.aheadOfCanonical === 1 ? ' commit' : ' commits'), 'var(--text)']);
  if (p.editedDays != null && p.lastDays != null && p.editedDays < p.lastDays) rows.push(['Edited', p.editedDays === 0 ? 'today' : p.editedDays + 'd ago', 'var(--text)']);
  return rows;
}

export function aheadBehindText(p, nowMs) {
  const base = p.ahead + ' / ' + p.behind;
  const note = fetchNote(p, nowMs);
  return note ? base + ' · ' + note : base;
}
