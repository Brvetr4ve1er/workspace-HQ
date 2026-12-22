// The collector's one pruned pass over a project's source: file count, LOC, TODO/FIXME,
// secret candidates, newest mtime. Lives here (not in collector.mjs, which reads the config
// and runs on import) so a test can drive it on an invented tree.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scanContent, summarizeHits, ALWAYS_SKIP_DIRS } from './secrets.mjs';

const TODO_RE = /\b(TODO|FIXME|HACK|XXX)\b/;
const TEST_FILE_RE = /(^|[._-])(test|spec)\.[mc]?[jt]sx?$/i;
const TEST_DIRS = new Set(['__tests__', '__test__', 'test', 'tests', 'spec', 'specs']);

/** Paths (relative to absPath) the project's own git ignores. One call per project. Not a repo, or any git trouble: nothing is ignored. */
export function gitIgnoredPaths(absPath, rels) {
  if (!rels.length || !fs.existsSync(path.join(absPath, '.git'))) return new Set();
  try {
    const r = spawnSync('git', ['-C', absPath, 'check-ignore', '--stdin', '-z'], {
      input: rels.join('\0') + '\0', encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    });
    if (r.error || (r.status !== 0 && r.status !== 1)) return new Set();
    return new Set(String(r.stdout || '').split('\0').filter(Boolean));
  } catch { return new Set(); }
}

/**
 * opts: { root, shouldPrune(name), srcExt:Set, extraSecretRes:[{name,re}], ignoredPaths(absPath, rels)->Set (default: git check-ignore) }
 * A subfolder holding its own .git (a nested clone), a .claude or .obsidian folder is never entered.
 */
export function walkSource(absPath, opts) {
  const { root, shouldPrune, srcExt, extraSecretRes = [], ignoredPaths = gitIgnoredPaths } = opts;
  let files = 0, loc = 0, todo = 0, newest = 0, test_files = 0;
  const newest3 = [];
  const hits = [];
  const stack = [absPath];
  while (stack.length) {
    const dir = stack.pop();
    const inTestDir = TEST_DIRS.has(path.basename(dir).toLowerCase());
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (ALWAYS_SKIP_DIRS.has(e.name) || shouldPrune(e.name)) continue;
        if (fs.existsSync(path.join(full, '.git'))) continue;   // a nested clone or worktree: its files are not this project's
        stack.push(full);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!srcExt.has(ext)) continue;
        files++;
        if (inTestDir || TEST_FILE_RE.test(e.name)) test_files++;
        let content;
        try {
          const st = fs.statSync(full);
          if (st.mtimeMs > newest) newest = st.mtimeMs;
          const rel = path.relative(absPath, full).replace(/\\/g, '/');
          if (newest3.length < 3) { newest3.push({ p: rel, m: st.mtimeMs }); newest3.sort((a, b) => a.m - b.m); }
          else if (st.mtimeMs > newest3[0].m) { newest3[0] = { p: rel, m: st.mtimeMs }; newest3.sort((a, b) => a.m - b.m); }
          if (st.size > 2_000_000) continue; // skip giant/minified bundles for line+secret work
          content = fs.readFileSync(full, 'utf8');
        } catch { continue; }
        loc += content.length ? content.split('\n').length : 0;
        if (TODO_RE.test(content)) {
          const m = content.match(new RegExp(TODO_RE, 'g'));
          todo += m ? m.length : 0;
        }
        const pattern = scanContent(content, extraSecretRes);
        if (pattern) hits.push({ pattern, rel: path.relative(absPath, full).replace(/\\/g, '/'), file: path.relative(root, full).replace(/\\/g, '/') });
      }
    }
  }
  const ignored = hits.length ? ignoredPaths(absPath, hits.map((h) => h.rel)) : new Set();
  const sum = summarizeHits(hits.filter((h) => !ignored.has(h.rel)));
  return { files, loc, todo_fixme: todo, test_files, recent_files: newest3.sort((a, b) => b.m - a.m).map((x) => x.p), ...sum, newest_mtime: newest };
}
