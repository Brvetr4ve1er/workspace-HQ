// GITHUB shaping — pure. Turns the raw GraphQL answers that collector/github.mjs fetches
// through the owner's own `gh` login into the data/github.json sidecar (CONTRACT 2026-10-26):
// every repo the account owns (private included) with CI + open PR/issue counts, the pull
// requests and issues that wait on the owner, the owner's own open PRs, and which repos are
// cloned on this machine. No I/O, no login hard-coded: the viewer login comes from the answer.

export const SIDECAR_V = 1;
export const MAX_AGE_MS = 10 * 60e3; // a scan reuses a snapshot younger than this (search budget is 30/min)
export const LIST_MAX = 30;          // rows per list; the counts stay exact
export const CI_RECENT_MS = 14 * 24 * 3600e3;   // a red default branch older than this is not counted as failing (same rule as the Brief)
export const STALE_DRAFT_MS = 30 * 24 * 3600e3; // a draft untouched this long is not waiting on anyone

// one call: the viewer, every repo they own (newest push first) with default-branch CI
export const REPOS_QUERY = `query{viewer{login repositories(first:100,ownerAffiliations:OWNER,orderBy:{field:PUSHED_AT,direction:DESC}){totalCount nodes{nameWithOwner name url isPrivate isFork isArchived pushedAt stargazerCount forkCount description primaryLanguage{name} issues(states:OPEN){totalCount} pullRequests(states:OPEN){totalCount} defaultBranchRef{name target{... on Commit{committedDate messageHeadline statusCheckRollup{state contexts(first:30){totalCount nodes{__typename ... on CheckRun{name status conclusion} ... on StatusContext{context state}}}} checkSuites(first:10){nodes{conclusion app{slug}}}}}}}}}`;

const PR_FIELDS = `... on PullRequest{number title url updatedAt isDraft repository{nameWithOwner} author{login __typename} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}`;
const ISSUE_FIELDS = `... on Issue{number title url updatedAt repository{nameWithOwner} author{login}}`;

// one call: the four lists, each a GitHub search scoped to the viewer's login
export function searchQuery(login) {
  const s = (alias, q, fields) => `${alias}:search(query:${JSON.stringify(q)},type:ISSUE,first:${LIST_MAX}){issueCount nodes{${fields}}}`;
  return `query{${[
    s('review', `is:pr is:open archived:false review-requested:${login}`, PR_FIELDS),
    s('assigned', `is:pr is:open archived:false assignee:${login}`, PR_FIELDS),
    s('onMine', `is:pr is:open archived:false user:${login} -author:${login}`, PR_FIELDS),
    s('authored', `is:pr is:open archived:false author:${login}`, PR_FIELDS),
    s('issues', `is:issue is:open archived:false assignee:${login}`, ISSUE_FIELDS),
  ].join(' ')}}`;
}

const str = (v) => (typeof v === 'string' ? v : '');
const int = (v) => (Number.isInteger(v) ? v : 0);
const nodes = (c) => (c && Array.isArray(c.nodes) ? c.nodes.filter((n) => n && typeof n === 'object') : []);
const ci = (rollup) => {
  const s = rollup && typeof rollup.state === 'string' ? rollup.state.toLowerCase() : '';
  return ['success', 'failure', 'error', 'pending', 'expected'].includes(s) ? (s === 'expected' ? 'pending' : s) : null;
};
const ms = (t) => { const n = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(n) ? n : null; };

// a status or check that only reports a deploy (Vercel, Netlify, ...) says nothing about tests
const DEPLOY_RE = /^(vercel|netlify|cloudflare|render\b|railway|heroku|fly\.io|deploy)/i;
const BOT_LOGIN_RE = /(\[bot\]$|^(dependabot|renovate|github-actions|copilot|snyk-bot|imgbot)(\b|$))/i;
export const isBot = (author) => !!author && typeof author === 'object' && (author.__typename === 'Bot' || BOT_LOGIN_RE.test(str(author.login)));

// The default branch's head commit -> { ci, ciSource, ciChecks }. Pure. Cancelled alone is not a failure, a deploy bot is never a
// green tick, a workflow that never started is "broken". With only a rollup word (no contexts) the word is all we know.
export function checkVerdict(rollup, suites) {
  const list = nodes(rollup && rollup.contexts);
  const total = int(rollup && rollup.contexts && rollup.contexts.totalCount) || list.length;
  const c = { total, failed: 0, cancelled: 0, skipped: 0, success: 0, pending: 0, startup: 0, failedNames: [] };
  let deploy = 0;
  for (const n of list) {
    const isRun = n.__typename === 'CheckRun';
    const label = str(isRun ? n.name : n.context);
    if (DEPLOY_RE.test(label)) { deploy++; continue; }
    const v = str(isRun ? n.conclusion : n.state).toUpperCase();
    if (isRun && str(n.status).toUpperCase() !== 'COMPLETED') c.pending++;
    else if (v === 'FAILURE' || v === 'TIMED_OUT' || v === 'ERROR') { c.failed++; if (label && c.failedNames.length < 5) c.failedNames.push(label.slice(0, 80)); }
    else if (v === 'STARTUP_FAILURE') c.startup++;
    else if (v === 'CANCELLED') c.cancelled++;
    else if (v === 'SKIPPED' || v === 'NEUTRAL' || v === 'STALE') c.skipped++;
    else if (v === 'SUCCESS') c.success++;
    else c.pending++; // PENDING, EXPECTED, ACTION_REQUIRED, unknown: not decided yet
  }
  // a workflow that never started leaves a check suite and no check run
  for (const s of nodes({ nodes: suites })) if (str(s.conclusion).toUpperCase() === 'STARTUP_FAILURE' && !DEPLOY_RE.test(str(s.app && s.app.slug))) c.startup++;
  const real = c.failed + c.cancelled + c.skipped + c.success + c.pending + c.startup;
  if (real > 0) {
    const verdict = c.failed ? 'failure' : c.startup ? 'broken' : c.pending ? 'pending' : c.success ? 'success' : c.cancelled ? 'cancelled' : null;
    return { ci: verdict, ciSource: 'actions', ciChecks: c };
  }
  if (deploy > 0) return { ci: null, ciSource: 'deploy-only', ciChecks: null };
  const word = ci(rollup);
  return word ? { ci: word, ciSource: 'actions', ciChecks: null } : { ci: null, ciSource: 'none', ciChecks: null };
}

// "https://github.com/a/b.git", "git@github.com:a/b.git", "ssh://git@github.com/a/b" → "a/b" (lower case); else null
export function normRemote(url) {
  const u = str(url).trim();
  const m = u.match(/^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return m ? (m[1] + '/' + m[2]).toLowerCase() : null;
}

function pr(n, kind) {
  const last = nodes(n.commits)[0];
  return { kind, repo: str(n.repository && n.repository.nameWithOwner), number: int(n.number), title: str(n.title), url: str(n.url),
    updatedAt: str(n.updatedAt), author: str(n.author && n.author.login), authorBot: isBot(n.author), draft: !!n.isDraft, ci: ci(last && last.commit && last.commit.statusCheckRollup) };
}

const byNewest = (a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0);

// viewer = REPOS_QUERY data.viewer; search = searchQuery data (null when that call failed);
// clones = [{ path, remote }] for the git folders found on this machine
export function shape({ viewer, search, clones = [], nowMs, partial = false, errors = [] }) {
  const login = str(viewer && viewer.login);
  const local = new Map();
  for (const c of Array.isArray(clones) ? clones : []) {
    const key = c && normRemote(c.remote);
    if (key && !local.has(key)) local.set(key, str(c.path));
  }
  const repos = nodes(viewer && viewer.repositories).map((n) => {
    const head = n.defaultBranchRef && n.defaultBranchRef.target;
    const full = str(n.nameWithOwner);
    return { full, name: str(n.name), url: str(n.url), private: !!n.isPrivate, fork: !!n.isFork, archived: !!n.isArchived,
      pushedAt: str(n.pushedAt), stars: int(n.stargazerCount), forks: int(n.forkCount), desc: str(n.description),
      lang: str(n.primaryLanguage && n.primaryLanguage.name), openPrs: int(n.pullRequests && n.pullRequests.totalCount),
      openIssues: int(n.issues && n.issues.totalCount), branch: str(n.defaultBranchRef && n.defaultBranchRef.name),
      lastCommit: head ? { at: str(head.committedDate), title: str(head.messageHeadline) } : null,
      ...checkVerdict(head && head.statusCheckRollup, head && head.checkSuites && head.checkSuites.nodes), local: local.get(full.toLowerCase()) || null };
  });
  // "waiting on you" = review requested from the owner, by a person who is not the owner, not a long-abandoned draft.
  // Bot PRs and everything else that merely touches the owner's repos are counted apart. One list per PR, strongest first.
  const seen = new Set(), waiting = [], bots = [], others = [];
  let staleDrafts = 0;
  for (const [alias, kind] of [['review', 'review'], ['assigned', 'assigned'], ['onMine', 'on-your-repo']]) {
    for (const n of nodes(search && search[alias])) {
      const p = pr(n, kind), k = p.repo + '#' + p.number;
      if (seen.has(k) || (login && p.author === login)) continue;
      seen.add(k);
      const upd = ms(p.updatedAt);
      if (p.draft && (upd === null || nowMs - upd > STALE_DRAFT_MS)) { staleDrafts++; continue; }
      (p.authorBot ? bots : kind === 'review' ? waiting : others).push(p);
    }
  }
  for (const l of [waiting, bots, others]) l.sort(byNewest);
  const mine = nodes(search && search.authored).map((n) => pr(n, 'mine')).filter((p) => !seen.has(p.repo + '#' + p.number)).sort(byNewest);
  const issues = nodes(search && search.issues).map((n) => ({ repo: str(n.repository && n.repository.nameWithOwner), number: int(n.number),
    title: str(n.title), url: str(n.url), updatedAt: str(n.updatedAt), author: str(n.author && n.author.login) })).sort(byNewest);
  const live = repos.filter((r) => !r.archived);
  const recent = (r) => { const t = ms(r.lastCommit && r.lastCommit.at); return t !== null && nowMs - t <= CI_RECENT_MS; };
  return {
    v: SIDECAR_V, state: 'ok', at: new Date(nowMs).toISOString(), login, partial: !!partial || !search, errors: errors.slice(0, 5),
    totals: {
      repos: int(viewer && viewer.repositories && viewer.repositories.totalCount) || repos.length,
      private: repos.filter((r) => r.private).length, archived: repos.length - live.length,
      stars: repos.reduce((s, r) => s + r.stars, 0), openPrs: live.reduce((s, r) => s + r.openPrs, 0),
      openIssues: live.reduce((s, r) => s + r.openIssues, 0), ciFailing: live.filter((r) => !r.fork && (r.ci === 'failure' || r.ci === 'error') && recent(r)).length,
      cloned: repos.filter((r) => r.local).length, waiting: search ? waiting.length : null,
      botPrs: bots.length, otherPrs: others.length, staleDrafts, ciBroken: live.filter((r) => !r.fork && r.ci === 'broken' && recent(r)).length,
    },
    repos, waiting: waiting.slice(0, LIST_MAX), mine: mine.slice(0, LIST_MAX), issues: issues.slice(0, LIST_MAX), bots: bots.slice(0, LIST_MAX), others: others.slice(0, LIST_MAX),
  };
}

// state: 'no-gh' (GitHub CLI not installed) · 'signed-out' (gh auth login needed) · 'error'
export function failed(state, message, nowMs, previous) {
  const out = { v: SIDECAR_V, state, at: new Date(nowMs).toISOString(), error: str(message).slice(0, 300) };
  // a failed refresh keeps the last good snapshot visible, marked stale, instead of blanking the view
  if (previous && previous.state === 'ok') return { ...previous, stale: true, staleReason: out.error || state, checkedAt: out.at };
  return out;
}
