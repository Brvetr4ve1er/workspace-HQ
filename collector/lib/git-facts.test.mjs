import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalBranch, commitsAheadOfCanonical, fetchedAt, nestedRepoOf, gitFacts } from './git-facts.mjs';

// A fake repo: `answers` maps the joined git args to stdout; anything else fails (null).
const fakeRun = (answers) => (abs, args) => {
  const k = args.join(' ');
  return Object.prototype.hasOwnProperty.call(answers, k) ? answers[k] : null;
};
const norm = (p) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '');
const fakeFs = ({ dirs = {}, mtimes = {} } = {}) => ({
  existsSync: (p) => { const n = norm(p); return dirs[n] !== undefined || n in mtimes || Object.keys(dirs).some((d) => d.startsWith(n + '/')); },
  readdirSync: (p) => (dirs[norm(p)] || []).map((n) => ({ name: n, isDirectory: () => { const c = norm(p) + '/' + n; return c in dirs || !(c in mtimes); } })),
  statSync: (p) => { const m = mtimes[norm(p)]; if (!m) throw new Error('ENOENT'); return { mtime: new Date(m) }; },
});

test('canonical: the remote HEAD wins, then main, then master, then the current branch, then the config', () => {
  assert.equal(canonicalBranch('/r', 'feat', fakeRun({ 'symbolic-ref refs/remotes/origin/HEAD': 'refs/remotes/origin/trunk' })), 'trunk');
  assert.equal(canonicalBranch('/r', 'feat', fakeRun({ 'rev-parse --verify --quiet refs/heads/main': 'abc' })), 'main');
  assert.equal(canonicalBranch('/r', 'feat', fakeRun({ 'rev-parse --verify --quiet refs/heads/master': 'abc' })), 'master');
  assert.equal(canonicalBranch('/r', 'feat', fakeRun({})), 'feat');
  assert.equal(canonicalBranch('/r', 'HEAD', fakeRun({}), 'main'), 'main', 'detached head: the config is the last resort');
  assert.equal(canonicalBranch('/r', null, fakeRun({})), null);
});

test('a master-only repo on master is not off its default branch', () => {
  const g = gitFacts('/r', {
    run: fakeRun({ 'config --get remote.origin.url': 'https://example.test/o/p.git', 'rev-parse --abbrev-ref HEAD': 'master', 'rev-list --count HEAD': '4', 'rev-parse --verify --quiet refs/heads/master': 'a', 'rev-list --count refs/heads/master..HEAD': '0', 'rev-list --count --branches --not --remotes': '0' }),
    fsApi: fakeFs({ dirs: { '/r/.git': [] } }),
  });
  assert.equal(g.canonical_branch, 'master');
  assert.equal(g.branch, 'master');
  assert.equal(g.commits_ahead_of_canonical, 0);
});

test('commits ahead of the default branch is measured, from the local branch or the remote one', () => {
  assert.equal(commitsAheadOfCanonical('/r', 'main', fakeRun({ 'rev-parse --verify --quiet refs/heads/main': 'a', 'rev-list --count refs/heads/main..HEAD': '430' })), 430);
  assert.equal(commitsAheadOfCanonical('/r', 'main', fakeRun({ 'rev-parse --verify --quiet refs/remotes/origin/main': 'a', 'rev-list --count refs/remotes/origin/main..HEAD': '7' })), 7);
  assert.equal(commitsAheadOfCanonical('/r', 'main', fakeRun({})), null, 'no such branch: unknown, not zero');
  assert.equal(commitsAheadOfCanonical('/r', null, fakeRun({})), null);
});

test('unpushed counts every local branch, and is only "unpushed" when a remote exists', () => {
  const base = { 'rev-parse --abbrev-ref HEAD': 'main', 'rev-list --count HEAD': '12', 'rev-list --count --branches --not --remotes': '6' };
  const withRemote = gitFacts('/r', { run: fakeRun({ ...base, 'config --get remote.origin.url': 'https://example.test/o/p.git', 'status -sb': '## main...origin/main' }), fsApi: fakeFs({ dirs: { '/r/.git': [] } }) });
  assert.equal(withRemote.ahead, 0, 'the current branch is in step');
  assert.equal(withRemote.unpushed_commits, 6, 'but another branch holds six commits no remote has');
  assert.equal(withRemote.unpushed, true);
  const noRemote = gitFacts('/r', { run: fakeRun(base), fsApi: fakeFs({ dirs: { '/r/.git': [] } }) });
  assert.equal(noRemote.unpushed_commits, 6);
  assert.equal(noRemote.unpushed, false, 'no remote is said by the no-remote flag, not by "unpushed"');
});

test('a repo with no commits has nothing unpushed and no ahead-of-default count', () => {
  const g = gitFacts('/r', { run: fakeRun({ 'rev-parse --abbrev-ref HEAD': 'main', 'rev-list --count HEAD': '0', 'status --porcelain': '?? a.txt' }), fsApi: fakeFs({ dirs: { '/r/.git': [] } }) });
  assert.equal(g.commits, 0);
  assert.equal(g.dirty, 1);
  assert.equal(g.unpushed_commits, 0);
  assert.equal(g.commits_ahead_of_canonical, null);
});

test('a folder that is not a repo says so', () => {
  const g = gitFacts('/r', { run: fakeRun({}), fsApi: fakeFs({ dirs: { '/r': [] } }) });
  assert.equal(g.has_git, false);
  assert.equal(g.unpushed_commits, 0);
  assert.equal(g.fetched_at, null);
});

test('fetched_at is the age of FETCH_HEAD, null when never fetched, and no fetch is run', () => {
  const calls = [];
  const run = (abs, args) => { calls.push(args.join(' ')); return args.join(' ') === 'rev-parse --git-common-dir' ? '.git' : null; };
  assert.equal(fetchedAt('/r', run, fakeFs({ mtimes: { '/r/.git/FETCH_HEAD': '2026-11-20T10:00:00.000Z' } })), '2026-11-20T10:00:00.000Z');
  assert.equal(fetchedAt('/r', run, fakeFs()), null);
  assert.ok(!calls.some((c) => /^fetch|^pull/.test(c)), 'read-only');
  assert.equal(fetchedAt('/r', () => null, fakeFs()), null);
});

test('only a remote-backed repo carries a fetch age', () => {
  const g = gitFacts('/r', { run: fakeRun({ 'rev-parse --abbrev-ref HEAD': 'main', 'rev-list --count HEAD': '3', 'rev-parse --git-common-dir': '.git' }), fsApi: fakeFs({ dirs: { '/r/.git': [] }, mtimes: { '/r/.git/FETCH_HEAD': '2026-11-20T10:00:00.000Z' } }) });
  assert.equal(g.fetched_at, null);
});

test('an empty outer repo holding exactly one nested repo is measured as the nested one', () => {
  const fsApi = fakeFs({ dirs: { '/outer/.git': [], '/outer': ['site', 'notes'], '/outer/site/.git': [] } });
  assert.equal(nestedRepoOf('/outer', { run: fakeRun({ 'rev-list --count HEAD': '0' }), fsApi }).replace(/\\/g, '/'), '/outer/site');
});

test('a nested repo is NOT taken over when the outer repo has commits, has two nested repos, or none', () => {
  const dirs = { '/outer/.git': [], '/outer': ['a', 'b'], '/outer/a/.git': [], '/outer/b/.git': [] };
  assert.equal(nestedRepoOf('/outer', { run: fakeRun({ 'rev-list --count HEAD': '0' }), fsApi: fakeFs({ dirs }) }), null, 'two');
  assert.equal(nestedRepoOf('/outer', { run: fakeRun({ 'rev-list --count HEAD': '5' }), fsApi: fakeFs({ dirs: { ...dirs, '/outer': ['a'], '/outer/b/.git': undefined } }) }), null, 'outer has commits');
  assert.equal(nestedRepoOf('/outer', { run: fakeRun({ 'rev-list --count HEAD': '0' }), fsApi: fakeFs({ dirs: { '/outer/.git': [], '/outer': ['a'] } }) }), null, 'none');
  assert.equal(nestedRepoOf('/plain', { run: fakeRun({}), fsApi: fakeFs({ dirs: { '/plain': ['a'] } }) }), null, 'not a repo');
});

test('pruned and dot folders are not nested-repo candidates', () => {
  const fsApi = fakeFs({ dirs: { '/outer/.git': [], '/outer': ['node_modules', '.claude', 'real'], '/outer/node_modules/.git': [], '/outer/.claude/.git': [], '/outer/real/.git': [] } });
  assert.equal(nestedRepoOf('/outer', { run: fakeRun({ 'rev-list --count HEAD': '0' }), fsApi, skip: (n) => n === 'node_modules' }).replace(/\\/g, '/'), '/outer/real');
});

test('fetched_at also follows packed-refs and the remote tracking refs, so a clone or a push is not "never fetched"', () => {
  const run = (abs, args) => (args.join(' ') === 'rev-parse --git-common-dir' ? '.git' : null);
  // a clone: no FETCH_HEAD, only packed-refs
  assert.equal(fetchedAt('/r', run, fakeFs({ mtimes: { '/r/.git/packed-refs': '2026-12-01T08:00:00.000Z' } })), '2026-12-01T08:00:00.000Z');
  // a push after an old fetch: the tracking ref is newer than FETCH_HEAD
  const f = fakeFs({
    dirs: { '/r/.git/refs/remotes': ['origin'], '/r/.git/refs/remotes/origin': ['main'] },
    mtimes: { '/r/.git/FETCH_HEAD': '2026-10-01T10:00:00.000Z', '/r/.git/refs/remotes/origin': '2026-12-02T09:00:00.000Z', '/r/.git/refs/remotes/origin/main': '2026-12-03T09:30:00.000Z' },
  });
  assert.equal(fetchedAt('/r', run, f), '2026-12-03T09:30:00.000Z');
});

test('fetched_at ignores a packed-refs rewrite (gc) and folder times when a fetch or tracking ref exists', () => {
  const run = (abs, args) => (args.join(' ') === 'rev-parse --git-common-dir' ? '.git' : null);
  const f = fakeFs({
    dirs: { '/r/.git/refs/remotes': ['origin'], '/r/.git/refs/remotes/origin': ['main'] },
    mtimes: { '/r/.git/FETCH_HEAD': '2026-10-01T10:00:00.000Z', '/r/.git/packed-refs': '2026-12-05T10:00:00.000Z', '/r/.git/refs/remotes/origin': '2026-12-05T11:00:00.000Z', '/r/.git/refs/remotes/origin/main': '2026-10-02T10:00:00.000Z' },
  });
  assert.equal(fetchedAt('/r', run, f), '2026-10-02T10:00:00.000Z');
  const onlyFetchHead = fakeFs({ mtimes: { '/r/.git/FETCH_HEAD': '2026-10-01T10:00:00.000Z', '/r/.git/packed-refs': '2026-12-05T10:00:00.000Z' } });
  assert.equal(fetchedAt('/r', run, onlyFetchHead), '2026-10-01T10:00:00.000Z');
});
