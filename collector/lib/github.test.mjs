import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shape, failed, normRemote, searchQuery, REPOS_QUERY, checkVerdict, isBot } from './github.mjs';

const NOW = Date.parse('2026-03-02T18:00:00Z');
const repo = (name, extra = {}) => ({
  nameWithOwner: 'octo-owner/' + name, name, url: 'https://github.com/octo-owner/' + name, isPrivate: false, isFork: false, isArchived: false,
  pushedAt: '2026-03-01T10:00:00Z', stargazerCount: 2, forkCount: 0, description: 'placeholder', primaryLanguage: { name: 'JavaScript' },
  issues: { totalCount: 1 }, pullRequests: { totalCount: 2 },
  defaultBranchRef: { name: 'main', target: { committedDate: '2026-03-01T09:00:00Z', messageHeadline: 'placeholder commit', statusCheckRollup: { state: 'SUCCESS' } } },
  ...extra,
});
const viewer = {
  login: 'octo-owner',
  repositories: { totalCount: 3, nodes: [
    repo('alpha'),
    repo('beta', { isPrivate: true, defaultBranchRef: { name: 'main', target: { committedDate: '2026-03-01T08:00:00Z', messageHeadline: 'y', statusCheckRollup: { state: 'FAILURE' } } } }),
    repo('gamma', { isArchived: true, defaultBranchRef: null, pullRequests: { totalCount: 5 } }),
  ] },
};
const prNode = (n, repoName, updatedAt, extra = {}) => ({ number: n, title: 'placeholder pr ' + n, url: `https://github.com/${repoName}/pull/${n}`, updatedAt,
  isDraft: false, repository: { nameWithOwner: repoName }, author: { login: 'someone' }, commits: { nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }] }, ...extra });

test('repos: CI, counts, private/archived, local clone by remote', () => {
  const out = shape({ viewer, search: {}, nowMs: NOW, clones: [{ path: 'C:/work/alpha', remote: 'git@github.com:Octo-Owner/alpha.git' }, { path: 'C:/x', remote: 'https://gitlab.com/a/b' }] });
  assert.equal(out.state, 'ok');
  assert.equal(out.login, 'octo-owner');
  assert.equal(out.at, '2026-03-02T18:00:00.000Z');
  const [a, b, g] = out.repos;
  assert.equal(a.ci, 'success'); assert.equal(a.local, 'C:/work/alpha'); assert.equal(a.lastCommit.title, 'placeholder commit');
  assert.equal(b.ci, 'failure'); assert.equal(b.private, true); assert.equal(b.local, null);
  assert.equal(g.ci, null); assert.equal(g.lastCommit, null); assert.equal(g.archived, true);
  // archived repos don't count toward open work
  assert.deepEqual(out.totals, { repos: 3, private: 1, archived: 1, stars: 6, openPrs: 4, openIssues: 2, ciFailing: 1, cloned: 1, waiting: 0, botPrs: 0, otherPrs: 0, staleDrafts: 0, ciBroken: 0 });
});

test('waiting: only review requests from people; bots and other touches counted apart; mine and issues', () => {
  const search = {
    review: { nodes: [prNode(1, 'other/x', '2026-03-01T00:00:00Z'), prNode(5, 'other/x', '2026-03-02T00:00:00Z', { author: { login: 'octo-owner', __typename: 'User' } }),
      prNode(6, 'other/z', '2026-03-02T01:00:00Z', { author: { login: 'robo', __typename: 'Bot' } })] },
    assigned: { nodes: [prNode(1, 'other/x', '2026-03-01T00:00:00Z'), prNode(2, 'other/y', '2026-03-02T00:00:00Z', { isDraft: true })] },
    onMine: { nodes: [prNode(7, 'octo-owner/alpha', '2026-02-01T00:00:00Z', { author: { login: 'dependabot' } }), prNode(8, 'octo-owner/alpha', '2026-02-10T00:00:00Z'), null] },
    authored: { nodes: [prNode(3, 'octo-owner/alpha', '2026-02-20T00:00:00Z', { commits: { nodes: [] } }), prNode(5, 'other/x', '2026-03-02T00:00:00Z')] },
    issues: { nodes: [{ number: 9, title: 'placeholder issue', url: 'https://github.com/other/x/issues/9', updatedAt: '2026-03-01T00:00:00Z', repository: { nameWithOwner: 'other/x' }, author: null }] },
  };
  const out = shape({ viewer, search, nowMs: NOW });
  assert.deepEqual(out.waiting.map((p) => [p.kind, p.number, p.authorBot]), [['review', 1, false]]);
  assert.equal(out.waiting[0].ci, 'pending');
  assert.deepEqual(out.bots.map((p) => p.number), [6, 7]);      // newest first; typename Bot and the dependabot login
  assert.ok(out.bots.every((p) => p.authorBot));
  assert.deepEqual(out.others.map((p) => [p.kind, p.number]), [['assigned', 2], ['on-your-repo', 8]]);
  assert.deepEqual(out.mine.map((p) => p.number), [5, 3]);       // the owner's own PRs live only here, even when review is requested of themselves
  assert.equal(out.issues[0].author, '');
  assert.equal(out.totals.waiting, 1);
  assert.deepEqual([out.totals.botPrs, out.totals.otherPrs, out.totals.staleDrafts], [2, 2, 0]);
  assert.equal(out.partial, false);
});

test('a draft untouched for 30 days is not waiting on anyone; a fresh draft still is', () => {
  const search = { review: { nodes: [
    prNode(1, 'other/x', '2026-01-20T00:00:00Z', { isDraft: true }),   // 41 days
    prNode(2, 'other/x', '2026-02-10T00:00:00Z', { isDraft: true }),   // 20 days
    prNode(3, 'other/x', '2026-01-01T00:00:00Z'),                      // old but not a draft: still waiting
  ] } };
  const out = shape({ viewer, search, nowMs: NOW });
  assert.deepEqual(out.waiting.map((p) => p.number), [2, 3]);
  assert.equal(out.totals.staleDrafts, 1);
});

test('isBot: the Bot type, a [bot] suffix and the usual bot logins; people are not bots', () => {
  assert.equal(isBot({ login: 'x', __typename: 'Bot' }), true);
  assert.equal(isBot({ login: 'some-app[bot]' }), true);
  assert.equal(isBot({ login: 'dependabot' }), true);
  assert.equal(isBot({ login: 'renovate' }), true);
  assert.equal(isBot({ login: 'robotics-fan', __typename: 'User' }), false);
  assert.equal(isBot(null), false);
});

const run = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion });
const roll = (nodesList, total) => ({ state: 'FAILURE', contexts: { totalCount: total ?? nodesList.length, nodes: nodesList } });

test('checkVerdict: failed checks make it red and are named; cancelled alone is not a failure', () => {
  const red = checkVerdict(roll([run('build', 'SUCCESS'), run('lint', 'FAILURE'), run('e2e', 'TIMED_OUT'), run('unit', 'CANCELLED'), run('docs', 'SKIPPED')]));
  assert.equal(red.ci, 'failure'); assert.equal(red.ciSource, 'actions');
  assert.deepEqual(red.ciChecks, { total: 5, failed: 2, cancelled: 1, skipped: 1, success: 1, pending: 0, startup: 0, failedNames: ['lint', 'e2e'] });
  const cancelled = checkVerdict(roll([run('build', 'CANCELLED'), run('lint', 'SKIPPED')]));
  assert.equal(cancelled.ci, 'cancelled');
  const mixed = checkVerdict(roll([run('build', 'CANCELLED'), run('lint', 'SUCCESS')]));
  assert.equal(mixed.ci, 'success');
});

test('checkVerdict: a deploy bot alone is "deploy-only", never a green tick; checks beside it still count', () => {
  const deployOnly = checkVerdict({ state: 'SUCCESS', contexts: { totalCount: 2, nodes: [{ __typename: 'StatusContext', context: 'Vercel – placeholder-site', state: 'SUCCESS' }, run('Vercel Preview Comments', 'SUCCESS')] } });
  assert.deepEqual(deployOnly, { ci: null, ciSource: 'deploy-only', ciChecks: null });
  const both = checkVerdict({ state: 'SUCCESS', contexts: { totalCount: 2, nodes: [{ __typename: 'StatusContext', context: 'Vercel – placeholder-site', state: 'SUCCESS' }, run('test', 'FAILURE')] } });
  assert.equal(both.ci, 'failure'); assert.equal(both.ciChecks.total, 2);
});

test('checkVerdict: a workflow that never started is "broken"; running checks are pending; nothing is none', () => {
  assert.equal(checkVerdict(null, [{ conclusion: 'STARTUP_FAILURE', app: { slug: 'github-actions' } }]).ci, 'broken');
  assert.equal(checkVerdict(roll([run('build', 'STARTUP_FAILURE')])).ci, 'broken');
  assert.equal(checkVerdict(null, [{ conclusion: 'STARTUP_FAILURE', app: { slug: 'vercel' } }]).ciSource, 'none');
  assert.equal(checkVerdict(roll([run('build', null, 'IN_PROGRESS'), run('lint', 'SUCCESS')])).ci, 'pending');
  assert.deepEqual(checkVerdict(null, []), { ci: null, ciSource: 'none', ciChecks: null });
  assert.deepEqual(checkVerdict({ state: 'SUCCESS' }, []), { ci: 'success', ciSource: 'actions', ciChecks: null });  // only the rollup word: all we know
});

test('repos carry the verdict; ciFailing counts recent, non-fork, non-archived reds only; broken is counted apart', () => {
  const at = (days) => new Date(NOW - days * 86400e3).toISOString();
  const head = (days, ctxs) => ({ name: 'main', target: { committedDate: at(days), messageHeadline: 'placeholder', statusCheckRollup: roll(ctxs) } });
  const v = { login: 'octo-owner', repositories: { totalCount: 5, nodes: [
    repo('fresh-red', { defaultBranchRef: head(2, [run('build', 'FAILURE')]) }),
    repo('old-red', { defaultBranchRef: head(20, [run('build', 'FAILURE')]) }),
    repo('fork-red', { isFork: true, defaultBranchRef: head(2, [run('build', 'FAILURE')]) }),
    repo('broken', { defaultBranchRef: head(3, [run('build', 'STARTUP_FAILURE')]) }),
    repo('deploys', { defaultBranchRef: head(1, [run('Vercel Preview Comments', 'SUCCESS')]) }),
  ] } };
  const out = shape({ viewer: v, search: {}, nowMs: NOW });
  assert.deepEqual(out.repos.map((r) => [r.name, r.ci, r.ciSource]), [['fresh-red', 'failure', 'actions'], ['old-red', 'failure', 'actions'], ['fork-red', 'failure', 'actions'], ['broken', 'broken', 'actions'], ['deploys', null, 'deploy-only']]);
  assert.deepEqual(out.repos[0].ciChecks.failedNames, ['build']);
  assert.equal(out.totals.ciFailing, 1);
  assert.equal(out.totals.ciBroken, 1);
});

test('a failed search call is partial, not empty-and-fine', () => {
  const out = shape({ viewer, search: null, nowMs: NOW, errors: ['search: rate limit'] });
  assert.equal(out.partial, true);
  assert.equal(out.totals.waiting, null);
  assert.deepEqual(out.errors, ['search: rate limit']);
  assert.equal(out.repos.length, 3);
});

test('junk in, empty lists out', () => {
  const out = shape({ viewer: { repositories: { nodes: [null, 3] } }, search: { review: 'x' }, clones: 'nope', nowMs: NOW });
  assert.deepEqual([out.repos, out.waiting, out.mine, out.issues], [[], [], [], []]);
  assert.equal(out.login, '');
});

test('normRemote', () => {
  assert.equal(normRemote('https://github.com/A/b.git'), 'a/b');
  assert.equal(normRemote('https://token@github.com/a/b/'), 'a/b');
  assert.equal(normRemote('ssh://git@github.com/a/b'), 'a/b');
  assert.equal(normRemote('git@github.com:a/b.c.git'), 'a/b.c');
  assert.equal(normRemote('https://gitlab.com/a/b'), null);
  assert.equal(normRemote('https://github.com/a'), null);
  assert.equal(normRemote(undefined), null);
});

test('failed: clean state, or the last good snapshot marked stale', () => {
  assert.deepEqual(failed('signed-out', 'run gh auth login', NOW, null), { v: 1, state: 'signed-out', at: '2026-03-02T18:00:00.000Z', error: 'run gh auth login' });
  const prev = shape({ viewer, search: {}, nowMs: NOW - 3600e3 });
  const out = failed('error', 'network', NOW, prev);
  assert.equal(out.state, 'ok'); assert.equal(out.stale, true); assert.equal(out.staleReason, 'network');
  assert.equal(out.at, prev.at); assert.equal(out.checkedAt, '2026-03-02T18:00:00.000Z');
});

test('queries are scoped to the login passed in, nothing hard-coded', () => {
  const q = searchQuery('octo-owner');
  assert.match(q, /review-requested:octo-owner/);
  assert.match(q, /user:octo-owner -author:octo-owner/);
  // every login qualifier names the login passed in; the repo query names none (it asks for the viewer)
  for (const m of q.matchAll(/(?:review-requested|assignee|user|author):([\w-]+)/g)) assert.equal(m[1], 'octo-owner');
  assert.doesNotMatch(REPOS_QUERY, /(?:user|owner|login):/);
  assert.match(REPOS_QUERY, /ownerAffiliations:OWNER/);
});
