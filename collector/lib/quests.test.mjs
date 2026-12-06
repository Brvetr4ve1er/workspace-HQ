import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoSatisfied, questCtx, deriveQuests } from './quests.mjs';

test('autoSatisfied is false for manual/empty', () => {
  assert.equal(autoSatisfied('manual', {}), false);
  assert.equal(autoSatisfied('', {}), false);
});

test('autoSatisfied evaluates a safe expression', () => {
  assert.equal(autoSatisfied('has_git && commits>0', { has_git: true, commits: 3 }), true);
  assert.equal(autoSatisfied('has_git && commits>0', { has_git: true, commits: 0 }), false);
});

test('deriveQuests raises a red gitinit quest for a repo with no git', () => {
  const p = { id: 'x', name: 'X', metrics: { git_safety: { has_git: false }, code_health: { build: 'green' } } };
  const { quests } = deriveQuests({
    prevQuests: [], projects: [p], prodById: new Map([['x', p]]),
    emptyCount: 0, today: '2026-07-06', questXpByTier: { red: 50, orange: 20, yellow: 10 },
  });
  assert.ok(quests.some((q) => q.id === 'q-x-gitinit' && q.tier === 'red'));
});

test('a done quest is raised again when its problem returns, as a new quest', () => {
  const p = { id: 'x', name: 'X', metrics: { git_safety: { has_git: true, has_remote: true, commits: 10, dirty: 48, ahead: 0, behind: 0, unpushed: false }, code_health: { build: 'green' } } };
  const prev = [{ id: 'q-x-commit-dirty', project_id: 'x', status: 'done', created: '2026-07-03', completed: '2026-07-30', carried_from: '2026-07-03', title: 'Commit X working tree (25 files)', auto_complete_when: 'dirty<=20', evidence: { dirty: 25 } }];
  const { quests } = deriveQuests({ prevQuests: prev, projects: [p], prodById: new Map([['x', p]]), emptyCount: 0, today: '2026-10-16', questXpByTier: { red: 50, orange: 20, yellow: 10 } });
  const open = quests.filter((q) => q.status === 'open');
  assert.equal(open.length, 1);
  assert.equal(open[0].id, 'q-x-commit-dirty-r2');
  assert.equal(open[0].reopened_from, 'q-x-commit-dirty');
  assert.equal(open[0].created, '2026-10-16');
  assert.ok(quests.some((q) => q.id === 'q-x-commit-dirty' && q.status === 'done'), 'the done one is kept for history');
});

test('a re-raised quest is not raised a third time while it is still open', () => {
  const p = { id: 'x', name: 'X', metrics: { git_safety: { has_git: true, has_remote: true, commits: 10, dirty: 48, ahead: 0, behind: 0, unpushed: false }, code_health: { build: 'green' } } };
  const prev = [
    { id: 'q-x-commit-dirty', project_id: 'x', status: 'done', created: '2026-07-03', completed: '2026-07-30', carried_from: '2026-07-03', title: 'Commit X working tree (25 files)', auto_complete_when: 'dirty<=20', evidence: { dirty: 25 } },
    { id: 'q-x-commit-dirty-r2', project_id: 'x', status: 'open', created: '2026-10-16', completed: null, carried_from: '2026-10-16', title: 'Commit X working tree (48 files)', auto_complete_when: 'dirty<=20', evidence: { dirty: 48 }, reopened_from: 'q-x-commit-dirty' },
  ];
  const { quests } = deriveQuests({ prevQuests: prev, projects: [p], prodById: new Map([['x', p]]), emptyCount: 0, today: '2026-10-17', questXpByTier: { red: 50, orange: 20, yellow: 10 } });
  assert.deepEqual(quests.filter((q) => q.status === 'open').map((q) => q.id), ['q-x-commit-dirty-r2']);
});

test('a dismissed quest stays quiet even when its problem is back', () => {
  const p = { id: 'x', name: 'X', metrics: { git_safety: { has_git: true, has_remote: true, commits: 10, dirty: 48, ahead: 0, behind: 0, unpushed: false }, code_health: { build: 'green' } } };
  const prev = [{ id: 'q-x-commit-dirty', project_id: 'x', status: 'dismissed', created: '2026-07-03', completed: null, carried_from: '2026-07-03', title: 'Commit X working tree (25 files)', auto_complete_when: 'dirty<=20', evidence: { dirty: 25 } }];
  const { quests } = deriveQuests({ prevQuests: prev, projects: [p], prodById: new Map([['x', p]]), emptyCount: 0, today: '2026-10-16', questXpByTier: { red: 50, orange: 20, yellow: 10 } });
  assert.equal(quests.filter((q) => q.status === 'open').length, 0);
});

const XP = { red: 50, orange: 20, yellow: 10 };
const live = (git) => ({ id: 'x', name: 'X', metrics: { git_safety: { has_git: true, has_remote: true, commits: 10, dirty: 0, ahead: 0, behind: 0, unpushed: false, ...git }, code_health: { build: 'green' } } });
const run = (p, prev, today = '2026-12-06') => deriveQuests({ prevQuests: prev, projects: [p], prodById: new Map([[p.id, p]]), emptyCount: 0, today, questXpByTier: XP });
const dq = (id, created, files) => ({ id, project_id: 'x', status: 'open', created, completed: null, carried_from: created, title: `Commit X working tree (${files} files)`, auto_complete_when: 'dirty<=2', evidence: { dirty: files } });

test('batch 12: a commit-dirty quest title and evidence are read from the live count, not the count at creation', () => {
  const { quests } = run(live({ dirty: 61 }), [dq('q-x-commit-dirty', '2026-11-01', 24)]);
  const q = quests.find((x) => x.id === 'q-x-commit-dirty');
  assert.equal(q.title, 'Commit X working tree (61 files)');
  assert.equal(q.evidence.dirty, 61);
});

test('batch 12: several open commit-dirty quests for one project become one; the oldest stays, the rest are closed with merged_into', () => {
  const prev = [dq('q-x-commit-dirty', '2026-11-01', 24), dq('q-x-commit-dirty-r2', '2026-11-10', 48), dq('q-x-commit-dirty-r3', '2026-11-20', 52)];
  const { quests } = run(live({ dirty: 61 }), prev);
  assert.deepEqual(quests.filter((q) => q.status === 'open').map((q) => q.id), ['q-x-commit-dirty']);
  const merged = quests.filter((q) => q.merged_into);
  assert.deepEqual(merged.map((q) => q.id).sort(), ['q-x-commit-dirty-r2', 'q-x-commit-dirty-r3']);
  assert.ok(merged.every((q) => q.status === 'dismissed' && q.merged_into === 'q-x-commit-dirty'));
});

test('batch 12: a merged duplicate does not silence the problem; a dismissal by the owner still does', () => {
  // the kept quest is later done, the tree gets dirty again: the problem is raised again
  const prev = [{ ...dq('q-x-commit-dirty', '2026-11-01', 24), status: 'done', completed: '2026-12-01' }, { ...dq('q-x-commit-dirty-r2', '2026-11-10', 48), status: 'dismissed', merged_into: 'q-x-commit-dirty' }];
  const again = run(live({ dirty: 40 }), prev).quests.filter((q) => q.status === 'open');
  assert.equal(again.length, 1);
  assert.match(again[0].id, /^q-x-commit-dirty-r\d+$/);
  const silenced = run(live({ dirty: 40 }), [{ ...dq('q-x-commit-dirty', '2026-11-01', 24), status: 'dismissed' }]).quests.filter((q) => q.status === 'open');
  assert.equal(silenced.length, 0);
});

test('batch 12: another project\'s commit quest is not touched', () => {
  const other = { ...dq('q-y-commit-dirty', '2026-11-01', 30), project_id: 'y', title: 'Commit Y working tree (30 files)' };
  const { quests } = run(live({ dirty: 61 }), [dq('q-x-commit-dirty', '2026-11-01', 24), other]);
  assert.equal(quests.find((q) => q.id === 'q-y-commit-dirty').title, 'Commit Y working tree (30 files)');
});

test('batch 12: the push quest counts commits on every branch and its title follows the live count', () => {
  const p = live({ unpushed: true, unpushed_commits: 6, ahead: 0 });
  const first = run(p, []).quests.find((q) => q.id === 'q-x-push');
  assert.equal(first.title, 'Push X (6 commits not pushed)');
  assert.equal(first.evidence.unpushed_commits, 6);
  const later = run(live({ unpushed: true, unpushed_commits: 1 }), [first]).quests.find((q) => q.id === 'q-x-push');
  assert.equal(later.title, 'Push X (1 commit not pushed)');
  const done = run(live({ unpushed: false, unpushed_commits: 0 }), [first]).quests.find((q) => q.id === 'q-x-push');
  assert.equal(done.status, 'done', 'pushing everything closes it');
});
