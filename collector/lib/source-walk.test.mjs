import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { walkSource, gitIgnoredPaths } from './source-walk.mjs';

const mixed = (n = 32) => ['aB3d', 'E5gH', '7jK9', 'mN1p', 'Q3sT', '5vW7', 'yZ2b', 'D4fG'].join('').slice(0, n);
const realKey = (tag) => `export const apiKey = "${mixed(30)}${tag}";\n`;
const put = (root, rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const OPTS = (root, extra = {}) => ({ root, shouldPrune: (n) => n === 'node_modules', srcExt: new Set(['.js', '.ts']), ...extra });

// The invented project of the golden: exactly one hit survives.
function buildProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-secrets-'));
  const proj = path.join(root, 'sample-shop');
  put(proj, 'src/app.js', realKey('Q1'));                                                   // the one real hit
  put(proj, 'src/placeholder.js', 'export const apiKey = "your_api_key_goes_here_please";\n');
  put(proj, 'src/env.js', `export const password = "${mixed(26)}"; // read from process.env first\n`);
  put(proj, 'src/analytics.js', `export const posthogToken = "phc_${mixed(36)}";\n`);
  put(proj, 'src/app.test.js', realKey('T1'));                                              // a test file with a key
  put(proj, '__mocks__/api.js', realKey('M1'));                                             // a mock
  put(proj, 'vendor-clone/lib.js', realKey('N1'));                                          // nested clone
  fs.mkdirSync(path.join(proj, 'vendor-clone', '.git'), { recursive: true });
  put(proj, '.claude/worktrees/wt/app.js', realKey('W1'));                                  // a worktree copy
  put(proj, '.obsidian/plugins/x/main.js', realKey('O1'));                                  // a plugin bundle
  put(proj, 'generated/gen.js', realKey('G1'));                                             // git-ignored
  put(proj, '.gitignore', 'generated/\n');
  const g = spawnSync('git', ['init', '-q'], { cwd: proj, windowsHide: true });
  assert.equal(g.status, 0, 'git init');
  return { root, proj };
}

test('golden: nested clone, worktree, plugin, ignored path, test, mock, placeholder, env read, public key: exactly one hit survives', () => {
  const { root, proj } = buildProject();
  try {
    const r = walkSource(proj, OPTS(root));
    assert.deepEqual(r.secrets.map((s) => s.file), ['sample-shop/src/app.js']);
    assert.equal(r.secrets[0].pattern, 'generic_secret_assignment');
    assert.equal(r.secret_files_capped, false);
    assert.equal(r.secrets_in_tests, 2);
    assert.deepEqual(r.secrets_in_tests_files.map((s) => s.file), ['sample-shop/__mocks__/api.js', 'sample-shop/src/app.test.js']);
    // the nested clone, worktree and plugin files are not counted as files either
    assert.ok(!JSON.stringify(r).includes('vendor-clone'));
    assert.equal(r.files, 7, 'app, placeholder, env, analytics, test, mock and gen; .gitignore is not source');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a project that is not a git repo ignores nothing and still walks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-secrets-'));
  try {
    put(root, 'p/src/a.js', realKey('Q1'));
    put(root, 'p/generated/b.js', realKey('Q2'));
    const r = walkSource(path.join(root, 'p'), OPTS(root));
    assert.equal(r.secrets.length, 2);
    assert.equal(gitIgnoredPaths(path.join(root, 'p'), ['a']).size, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the cap applies to real hits after the filter; test hits cannot use it up', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-secrets-'));
  try {
    for (let i = 0; i < 28; i++) put(root, `p/src/f${i}.js`, realKey('R' + i));
    for (let i = 0; i < 6; i++) put(root, `p/tests/t${i}.js`, realKey('S' + i));
    const r = walkSource(path.join(root, 'p'), OPTS(root, { ignoredPaths: () => new Set() }));
    assert.equal(r.secrets.length, 25);
    assert.equal(r.secret_files_capped, true);
    assert.equal(r.secrets_in_tests, 6);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a git trouble answer (exit 128) is read as nothing ignored', () => {
  const { root, proj } = buildProject();
  try {
    fs.rmSync(path.join(proj, '.git', 'HEAD'), { force: true });   // a broken repo
    assert.equal(gitIgnoredPaths(proj, ['generated/gen.js']).size, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
