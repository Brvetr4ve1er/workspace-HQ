import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildProject, deterministicCompletion } from './projects.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const RAW = JSON.parse(readFileSync(join(here, '__fixtures__', 'raw-metrics.sample.json'), 'utf8'));
// schema/ lives at the repo root — two levels up from collector/lib/.
const GCFG = JSON.parse(readFileSync(join(here, '..', '..', 'schema', 'gamification.config.json'), 'utf8'));
const rp = RAW.products.find((p) => !p.missing);

test('deterministicCompletion stays within [3, 95]', () => {
  const pct = deterministicCompletion(rp);
  assert.ok(pct >= 3 && pct <= 95);
});

test('buildProject returns a product with id, level, metrics', () => {
  const p = buildProject(rp, { prevProj: new Map(), enrichProj: {}, config: GCFG });
  assert.equal(p.id, rp.id);
  assert.equal(p.kind, 'product');
  assert.ok(p.metrics.git_safety);
  assert.ok(typeof p.level === 'number');
});

test('batch 12: the filtered secret count and the new flags pass through to risk_security; the quest says files', () => {
  const raw = (sec) => ({ ...rp, security: sec });
  const p = buildProject(raw({ secret_count: 3, secrets: [{ pattern: 'generic_secret_assignment', file: 'a/x.js' }], secret_files_capped: false, secrets_in_tests: 5, secrets_in_tests_files: [] }), { prevProj: new Map(), enrichProj: {}, config: GCFG });
  assert.equal(p.metrics.risk_security.secrets_found, 3);
  assert.equal(p.metrics.risk_security.secret_files_capped, false);
  assert.equal(p.metrics.risk_security.secrets_in_tests, 5);
  assert.ok(p.side_quests.some((q) => q.id.endsWith('-secrets') && /Rotate the keys in 3 files/.test(q.title)));
  const capped = buildProject(raw({ secret_count: 25, secrets: [], secret_files_capped: true, secrets_in_tests: 0 }), { prevProj: new Map(), enrichProj: {}, config: GCFG });
  assert.ok(capped.side_quests.some((q) => /Rotate the keys in 25\+ files/.test(q.title)));
  const testsOnly = buildProject(raw({ secret_count: 0, secrets: [], secret_files_capped: false, secrets_in_tests: 7 }), { prevProj: new Map(), enrichProj: {}, config: GCFG });
  assert.equal(testsOnly.metrics.risk_security.secrets_found, 0);
  assert.ok(!testsOnly.side_quests.some((q) => q.id.endsWith('-secrets')), 'test-only hits raise no quest');
  const old = buildProject(raw({ secret_count: 0, secrets: [] }), { prevProj: new Map(), enrichProj: {}, config: GCFG });
  assert.equal(old.metrics.risk_security.secret_files_capped, false);
  assert.equal(old.metrics.risk_security.secrets_in_tests, 0);
});

test('batch 12 dish 2: the git truth passes through to git_safety and activity', () => {
  const mk = (git, extra = {}) => buildProject({ ...rp, git: { ...rp.git, ...git }, ...extra }, { prevProj: new Map(), enrichProj: {}, config: GCFG });
  const p = mk({ unpushed: true, unpushed_commits: 6, commits_ahead_of_canonical: 430, fetched_at: '2026-11-20T10:00:00.000Z', measured_in_nested_repo: true });
  const gs = p.metrics.git_safety;
  assert.equal(gs.unpushed_commits, 6);
  assert.equal(gs.commits_ahead_of_canonical, 430);
  assert.equal(gs.fetched_at, '2026-11-20T10:00:00.000Z');
  assert.equal(gs.measured_in_nested_repo, true);
  assert.equal(p.activity.days_since_modified, rp.activity.days_since_modified ?? null);
  // an older raw file without the fields stays valid and shows none of them
  const old = mk({ unpushed_commits: undefined, commits_ahead_of_canonical: undefined, fetched_at: undefined, measured_in_nested_repo: undefined });
  for (const k of ['unpushed_commits', 'commits_ahead_of_canonical', 'fetched_at', 'measured_in_nested_repo']) assert.ok(!(k in old.metrics.git_safety), k + ' absent');
});

test('batch 12 dish 2: a master-only repo on master is not flagged; a different default branch is', () => {
  const on = (branch, canonical) => buildProject({ ...rp, canonical_branch: canonical, git: { ...rp.git, has_git: true, branch } }, { prevProj: new Map(), enrichProj: {}, config: GCFG }).metrics.git_safety.flags;
  assert.ok(!on('master', 'master').includes('non-canonical-branch'));
  assert.ok(on('feature-x', 'master').includes('non-canonical-branch'));
  assert.ok(!on('feature-x', null).includes('non-canonical-branch'), 'unknown default: no flag');
});
