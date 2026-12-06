import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchNote, gitTruthRows, aheadBehindText } from './git-truth.mjs';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const day = (n) => new Date(NOW - n * 86400000).toISOString();
const p = (o = {}) => ({ hasGit: true, remote: 'example.test/o/p', ahead: 2, behind: 4, branch: 'main', canonical: 'main', lastDays: 10, editedDays: 10, unpushedAll: 0, aheadOfCanonical: 0, fetchedAt: day(1), ...o });

test('the fetch note appears only when the remote refs are older than two days', () => {
  assert.equal(fetchNote(p({ fetchedAt: day(1) }), NOW), '');
  assert.equal(fetchNote(p({ fetchedAt: day(2) }), NOW), '');
  assert.equal(fetchNote(p({ fetchedAt: day(5) }), NOW), 'as of fetch 5 days ago');
});

test('never-fetched is said for a repo with a remote; an old scan, no remote and a past snapshot say nothing', () => {
  assert.equal(fetchNote(p({ fetchedAt: null }), NOW), 'never fetched');
  assert.equal(fetchNote(p({ fetchedAt: null, unpushedAll: null }), NOW), '', 'old scan: unknown, not "never"');
  assert.equal(fetchNote(p({ remote: 'none', fetchedAt: null }), NOW), '');
  assert.equal(fetchNote(p({ fetchedAt: day(9) }), null), '', 'a past snapshot has no "now"');
  assert.equal(fetchNote(p({ hasGit: false }), NOW), '');
});

test('ahead / behind carries the note', () => {
  assert.equal(aheadBehindText(p({ fetchedAt: day(7) }), NOW), '2 / 4 · as of fetch 7 days ago');
  assert.equal(aheadBehindText(p({ fetchedAt: day(0) }), NOW), '2 / 4');
});

test('extra rows: commits on no remote, commits ahead of the default, and "edited" only when newer than the last commit', () => {
  const rows = gitTruthRows(p({ unpushedAll: 6, aheadOfCanonical: 430, branch: 'feature', editedDays: 1, lastDays: 20 }), NOW);
  assert.deepEqual(rows.map((r) => r[0]), ['Not on any remote', 'Ahead of main', 'Edited']);
  assert.equal(rows[0][1], '6 commits (every branch)');
  assert.equal(rows[1][1], '430 commits');
  assert.equal(rows[2][1], '1d ago');
});

test('an old scan or a clean repo adds no rows that were not true before', () => {
  assert.deepEqual(gitTruthRows(p({ unpushedAll: null, aheadOfCanonical: null, editedDays: null }), NOW), []);
  assert.deepEqual(gitTruthRows(p({ remote: 'none', unpushedAll: 3 }), NOW), [], 'no remote: the Remote row already says it');
  assert.deepEqual(gitTruthRows(p({ hasGit: false }), NOW), []);
});
