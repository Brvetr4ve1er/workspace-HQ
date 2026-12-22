import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gitRisk } from './git-risk.mjs';

test('no git => high risk with no-git flag', () => {
  const r = gitRisk({ has_git: false });
  assert.equal(r.risk, 'high');
  assert.ok(r.flags.includes('no-git'));
});

test('clean synced repo => low risk', () => {
  const r = gitRisk({ has_git: true, has_remote: true, commits: 10, dirty: 0, unpushed: false, behind: 0 });
  assert.equal(r.risk, 'low');
  assert.deepEqual(r.flags, []);
});

test('unpushed => medium risk', () => {
  const r = gitRisk({ has_git: true, has_remote: true, commits: 10, dirty: 0, unpushed: true, behind: 0 });
  assert.equal(r.risk, 'medium');
  assert.ok(r.flags.includes('unpushed'));
});

const repo = (o) => ({ has_git: true, has_remote: false, commits: 1, dirty: 0, unpushed: false, unpushed_commits: 1, behind: 0, ...o });

test('a clean, quiet one-commit repo with no remote is not rated above one with many local-only commits', () => {
  const quiet = gitRisk(repo({}), { days_since_commit: 200 });
  const heavy = gitRisk(repo({ commits: 80, unpushed_commits: 80 }), { days_since_commit: 200 });
  assert.equal(quiet.risk, 'medium');
  assert.equal(heavy.risk, 'high');
  assert.ok(quiet.flags.includes('no-remote'));
});

test('a no-remote repo with a few commits turns high only while it is being worked on', () => {
  assert.equal(gitRisk(repo({ commits: 5, unpushed_commits: 5 }), { days_since_commit: 3 }).risk, 'high');
  assert.equal(gitRisk(repo({ commits: 5, unpushed_commits: 5 }), { days_since_commit: 90 }).risk, 'medium');
  assert.equal(gitRisk(repo({ commits: 5, unpushed_commits: 5 })).risk, 'medium', 'age unknown: not guessed recent');
});

test('many uncommitted files and no commits stay high in every case', () => {
  assert.equal(gitRisk(repo({ dirty: 21 }), { days_since_commit: 500 }).risk, 'high');
  assert.equal(gitRisk(repo({ commits: 0, unpushed_commits: 0 })).risk, 'high');
});

test('with a remote, a commit on another branch that no remote holds is medium, and a pile of them is high', () => {
  assert.equal(gitRisk(repo({ has_remote: true, unpushed: true, unpushed_commits: 6 })).risk, 'medium');
  assert.equal(gitRisk(repo({ has_remote: true, unpushed: true, unpushed_commits: 30, commits: 90 })).risk, 'high');
  assert.equal(gitRisk(repo({ has_remote: true, commits: 12, unpushed_commits: 0 })).risk, 'low');
});

test('old scan data without the count still rates from the boolean', () => {
  const r = gitRisk({ has_git: true, has_remote: true, commits: 9, dirty: 0, unpushed: true, ahead: 3, behind: 0 });
  assert.equal(r.risk, 'medium');
});
