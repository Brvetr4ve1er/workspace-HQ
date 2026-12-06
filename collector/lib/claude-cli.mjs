// Finding the Claude command-line tool, once, for every unattended `claude -p` caller (enrich.mjs, weekly-narrator.mjs).
// Node 20.12+/22+ refuse to spawn a .cmd/.bat without a shell (EINVAL), which once made every scan log "claude CLI not found"
// and carry stale enrichment forward. Prefer the real binary behind the npm shim; fall back to the shim through a shell.
// Pure over injected seams so a test never runs a real program:
//   findClaude({ env?, existsSync?, probe? }) -> { cmd, shell } | null
//     probe(cmd, shell) must return normally when `cmd --version` works and throw otherwise.
//   explainClaudeFailure(r, { timeoutMs? }) -> { reason: 'no-cli'|'timeout'|'exit'|'empty', text }
//     r is a spawnSync result (or null when no tool was found); text is one plain sentence saying what actually failed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FALLBACK_APPDATA = path.join(os.homedir(), 'AppData', 'Roaming');

export function candidates(env = process.env) {
  const npm = env.HQ_CLAUDE_NPM_DIR || path.join(env.APPDATA || FALLBACK_APPDATA, 'npm');
  return [
    { cmd: path.join(npm, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), shell: false },
    { cmd: path.join(npm, 'claude.cmd'), shell: true },
    { cmd: 'claude', shell: true },
  ];
}

const realProbe = (cmd, shell) => { execFileSync(shell ? JSON.stringify(cmd) : cmd, ['--version'], { stdio: 'ignore', shell, timeout: 20_000 }); };

export function findClaude({ env = process.env, existsSync = fs.existsSync, probe = realProbe } = {}) {
  for (const c of candidates(env)) {
    if (!c.shell && !existsSync(c.cmd)) continue;
    try { probe(c.cmd, c.shell); return c; }
    catch { /* next */ }
  }
  return null;
}

// One sentence about what went wrong, never more than the start of the tool's own error text, with no paths or prompt text.
export function explainClaudeFailure(r, { timeoutMs = 0 } = {}) {
  if (!r) return { reason: 'no-cli', text: 'No Claude command-line tool was found on this machine, so no model wrote this.' };
  if (r.error && r.error.code === 'ETIMEDOUT') {
    const s = timeoutMs ? Math.round(timeoutMs / 1000) : null;
    return { reason: 'timeout', text: 'The Claude command-line tool timed out' + (s ? ' after ' + s + ' seconds' : '') + ', so no model wrote this.' };
  }
  if (r.error) return { reason: 'exit', text: 'The Claude command-line tool could not be started (' + String(r.error.code || r.error.message || 'error').slice(0, 60) + '), so no model wrote this.' };
  if (r.status !== 0) {
    const err = String(r.stderr || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return { reason: 'exit', text: 'The Claude command-line tool exited with code ' + (r.status === null || r.status === undefined ? 'unknown' : r.status) + (err ? ' (' + err + ')' : '') + ', so no model wrote this.' };
  }
  return { reason: 'empty', text: 'The Claude command-line tool answered with nothing, so no model wrote this.' };
}
