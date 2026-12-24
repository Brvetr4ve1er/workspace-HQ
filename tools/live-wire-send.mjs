// The relay Claude Code's hooks run (installed by tools/live-wire.mjs): reads one hook event on stdin and hands it to WorkspaceHQ on this PC.
//   node tools/live-wire-send.mjs            every event: sent and forgotten, prints nothing
//   node tools/live-wire-send.mjs --wait     PermissionRequest only: waits for the owner's answer in WorkspaceHQ and prints it for Claude Code
//
// Why a relay and not an HTTP hook: with the app closed, an HTTP hook prints a "hook failed" line in the owner's terminal at every event
// (seen on Claude Code 2.1.358). This one is silent: app closed, no key, a damaged event or a timeout all end as "no opinion", exit 0, and
// Claude Code carries on with its own prompt. It never approves by itself: it prints a decision only when WorkspaceHQ answered one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.HQ_DATA_DIR || path.join(ROOT, 'data');
const PORT = Number(process.env.HQ_LIVE_PORT) || 47821;   // tests only
const wait = process.argv.includes('--wait');
const quiet = () => process.exit(0);
process.on('uncaughtException', quiet);
process.on('unhandledRejection', quiet);

// `claude -p` (the nightly run, the in-app chat) has nobody at a prompt: never make it wait
if (wait && String(process.env.CLAUDE_CODE_ENTRYPOINT || '').startsWith('sdk')) quiet();

let raw = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) { raw += c; if (raw.length > 8 * 1024 * 1024) quiet(); }
let e;
try { e = JSON.parse(raw); } catch { quiet(); }
if (!e || typeof e !== 'object') quiet();
let key;
try { key = fs.readFileSync(path.join(DATA, '.hooks-key'), 'utf8').trim(); } catch { quiet(); }
if (!/^[0-9a-f]{64}$/.test(key)) quiet();

const input = e.tool_input && typeof e.tool_input === 'object' ? e.tool_input : null;
const TEST = /(^|[\s;&|(])(npm (run )?test|npm t|pnpm (run )?test|yarn (run )?test|npx (vitest|jest|playwright)|vitest|jest|pytest|node --test|cargo test|go test|dotnet test|playwright test)\b/;
// Only what the receiver uses leaves this process. The prompt, the answer and the tool's output are never sent.
const body = {
  event: e.hook_event_name, session: e.session_id, cwd: e.cwd, tool: e.tool_name, agent: e.agent_id, reason: e.reason, source: e.source, 
  hint: input && typeof input.command === 'string' && TEST.test(input.command) ? 'test' : undefined,
  ih: input ? crypto.createHash('sha256').update(String(e.tool_name) + '\0' + JSON.stringify(input)).digest('hex').slice(0, 16) : undefined,
  ...(wait ? { input } : {}),
};
const text = JSON.stringify(body);
const req = http.request({ host: '127.0.0.1', port: PORT, path: wait ? '/live/ask' : '/live/event', method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'X-HQ-Live': key } }, (res) => {
  let out = '';
  res.setEncoding('utf8');
  res.on('data', (c) => { out += c; if (out.length > 4096) quiet(); });
  res.on('end', () => {
    if (!wait || res.statusCode !== 200) quiet();
    let a;
    try { a = JSON.parse(out); } catch { quiet(); }
    if (a?.decision !== 'allow' && a?.decision !== 'deny') quiet();
    const decision = a.decision === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: 'The owner said no in WorkspaceHQ.' };
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }), quiet);
  });
});
req.on('error', quiet);
if (!wait) req.setTimeout(1500, quiet);
req.end(text);
