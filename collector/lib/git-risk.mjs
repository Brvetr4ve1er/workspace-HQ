// Classify a project's git safety into a risk tier + human-readable flags.
// Pure; no I/O. `activity` (optional) is { days_since_commit } so a quiet repo is not
// rated like a busy one. The tier weighs the count of commits that no remote holds
// (`unpushed_commits`, every local branch) and how recent the work is.
const ACTIVE_DAYS = 14;        // "recent work"
const MANY_LOCAL_ONLY = 10;    // many commits with no remote at all
const MANY_UNPUSHED = 25;      // many commits not on any remote branch (a remote exists)

export function gitRisk(g, activity = {}) {
  const flags = [];
  if (!g.has_git) { flags.push('no-git'); return { risk: 'high', flags }; }
  if (g.commits === 0) flags.push('no-commits');
  if (!g.has_remote) flags.push('no-remote');
  if (g.dirty > 20) flags.push('many-dirty');
  if (g.unpushed) flags.push('unpushed');
  // older scan data has no count: fall back to the boolean / the current branch's ahead
  const count = Number.isFinite(g.unpushed_commits) ? g.unpushed_commits : (g.unpushed ? (g.ahead || 1) : 0);
  const days = Number.isFinite(activity.days_since_commit) ? activity.days_since_commit : null;
  const recent = days !== null && days <= ACTIVE_DAYS;

  if (g.commits === 0 || g.dirty > 20) return { risk: 'high', flags };
  if (!g.has_remote) {
    // nothing is backed up: how much is at stake decides, not the bare absence of a remote
    const atStake = Number.isFinite(g.unpushed_commits) ? count : g.commits;
    const risk = atStake >= MANY_LOCAL_ONLY || (atStake >= 3 && recent) ? 'high' : 'medium';
    return { risk, flags };
  }
  if (count >= MANY_UNPUSHED) return { risk: 'high', flags };
  const risk = (g.unpushed || (g.dirty >= 6 && g.dirty <= 20) || g.behind > 0) ? 'medium' : 'low';
  return { risk, flags };
}
