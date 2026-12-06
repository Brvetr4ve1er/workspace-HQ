// Git facts for one project folder. All git and file-system access goes through the
// injected `run(absPath, args)` (returns trimmed stdout, or null on failure) and `fsApi`
// ({ existsSync, readdirSync, statSync }), so the unit tests drive it with fixtures and
// never touch a real repository.
import nodeFs from 'node:fs';
import path from 'node:path';

const int = (s) => { const n = parseInt(s, 10); return Number.isFinite(n) ? n : null; };

// The repo's default branch. Order: the remote's own HEAD, then main, then master, then
// whatever is checked out; `fallback` (the config's value) only when git can say nothing.
export function canonicalBranch(abs, branch, run, fallback = null) {
  const sym = run(abs, ['symbolic-ref', 'refs/remotes/origin/HEAD']);
  if (sym && sym.startsWith('refs/remotes/origin/')) return sym.slice('refs/remotes/origin/'.length);
  for (const name of ['main', 'master']) {
    if (run(abs, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + name])) return name;
  }
  if (branch && branch !== 'HEAD') return branch;
  return fallback || null;
}

// Commits on HEAD that the default branch does not hold (deterministic "N unmerged").
export function commitsAheadOfCanonical(abs, canonical, run) {
  if (!canonical) return null;
  for (const ref of ['refs/heads/' + canonical, 'refs/remotes/origin/' + canonical]) {
    if (!run(abs, ['rev-parse', '--verify', '--quiet', ref])) continue;
    return int(run(abs, ['rev-list', '--count', ref + '..HEAD']));
  }
  return null;
}

// When the remote refs were last brought up to date: the newest of FETCH_HEAD and the FILES under
// refs/remotes (a push updates a tracking ref without touching FETCH_HEAD). packed-refs counts only
// for a clone that has neither, because `git gc` and `git pack-refs` rewrite it with no network
// contact, and folder times are never read (pruning a branch moves them). Never runs a fetch.
export function fetchedAt(abs, run, fsApi = nodeFs) {
  const common = run(abs, ['rev-parse', '--git-common-dir']);
  if (!common) return null;
  const base = path.resolve(abs, common);
  const mtime = (p) => { try { const t = fsApi.statSync(p).mtime.getTime(); return Number.isFinite(t) ? t : null; } catch { return null; } };
  const times = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = fsApi.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const child = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth > 0) walk(child, depth - 1); continue; }
      const t = mtime(child);
      if (t !== null) times.push(t);
    }
  };
  const fh = mtime(path.join(base, 'FETCH_HEAD'));
  if (fh !== null) times.push(fh);
  walk(path.join(base, 'refs', 'remotes'), 4);
  if (!times.length) { const pr = mtime(path.join(base, 'packed-refs')); if (pr !== null) times.push(pr); }
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

// A configured folder that is an EMPTY repo (no commits) holding exactly one nested git
// repo is measured as that nested repo, so git facts and file counts come from one tree.
export function nestedRepoOf(abs, { run, fsApi = nodeFs, skip = () => false } = {}) {
  if (!fsApi.existsSync(path.join(abs, '.git'))) return null;
  const outerCommits = int(run(abs, ['rev-list', '--count', 'HEAD']));
  if (outerCommits) return null;
  let entries;
  try { entries = fsApi.readdirSync(abs, { withFileTypes: true }); } catch { return null; }
  const hits = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || skip(e.name)) continue;
    const child = path.join(abs, e.name);
    if (fsApi.existsSync(path.join(child, '.git'))) hits.push(child);
  }
  return hits.length === 1 ? hits[0] : null;
}

export function gitFacts(abs, { run, fsApi = nodeFs, configCanonical = null } = {}) {
  if (!fsApi.existsSync(path.join(abs, '.git'))) {
    return { has_git: false, has_remote: false, remote: null, branch: null, commits: 0, dirty: 0, ahead: 0, behind: 0, unpushed: false, unpushed_commits: 0, commits_ahead_of_canonical: null, fetched_at: null, last_commit_date: null };
  }
  const remote = run(abs, ['config', '--get', 'remote.origin.url']);
  const branch = run(abs, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const commits = int(run(abs, ['rev-list', '--count', 'HEAD'])) || 0;
  const porcelain = run(abs, ['status', '--porcelain']);
  const dirty = porcelain ? porcelain.split('\n').filter(Boolean).length : 0;
  const lastDate = run(abs, ['log', '-1', '--format=%cI']);
  const lastSubject = run(abs, ['log', '-1', '--format=%s']);
  let ahead = 0, behind = 0;
  const sb = run(abs, ['status', '-sb']);
  if (sb) {
    const head = sb.split('\n')[0] || '';
    const am = head.match(/ahead (\d+)/);
    const bm = head.match(/behind (\d+)/);
    if (am) ahead = parseInt(am[1], 10);
    if (bm) behind = parseInt(bm[1], 10);
  }
  // every local branch, not just the current branch's upstream
  const unpushedCommits = commits > 0 ? (int(run(abs, ['rev-list', '--count', '--branches', '--not', '--remotes'])) || 0) : 0;
  const canonical = canonicalBranch(abs, branch, run, configCanonical);
  return {
    has_git: true,
    has_remote: !!remote,
    remote: remote ? remote.replace(/\.git$/, '').replace(/^https?:\/\//, '') : null,
    branch,
    commits,
    dirty,
    ahead,
    behind,
    unpushed: !!remote && unpushedCommits > 0,
    unpushed_commits: unpushedCommits,
    commits_ahead_of_canonical: commits > 0 ? commitsAheadOfCanonical(abs, canonical, run) : null,
    fetched_at: remote ? fetchedAt(abs, run, fsApi) : null,
    canonical_branch: canonical,
    last_commit_date: lastDate || null,
    last_commit_subject: lastSubject || null,
  };
}
