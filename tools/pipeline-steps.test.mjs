// node --test tools/pipeline-steps.test.mjs
// The run record, live step logging, per-step time limits and the 3-minute scan gap (tools/pipeline-steps.ps1, run-pipeline.ps1).
// Every case runs real Windows PowerShell 5.1 hidden, against a temp folder: the helper is driven by a tiny harness, and
// run-pipeline.ps1 itself runs from a temp copy whose steps are stubs that only print and exit. No owner data is read,
// nothing visible opens (windowsHide), no real scan runs. Skipped when powershell.exe is absent. Placeholder names only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const HAVE_PS = process.platform === 'win32'
  && spawnSync('powershell.exe', ['-NoProfile', '-Command', 'exit 0'], { windowsHide: true }).status === 0;
const SKIP = HAVE_PS ? false : 'powershell.exe is not available on this machine';

const cleanup = [];
after(() => { for (const d of cleanup) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });
const readLog = (f) => (fs.existsSync(f) ? fs.readFileSync(f).toString('utf16le').replace(/^﻿/, '') : '');   // Windows PowerShell 5.1 writes its Tee-Object logs as UTF-16
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); cleanup.push(d); return d; };

function runPs(args, env, onOutput) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { windowsHide: true, env: { ...process.env, ...env } });
    let stdout = '', stderr = '';
    child.stdout.on('data', (b) => { stdout += b; if (onOutput) onOutput(stdout, child); });
    child.stderr.on('data', (b) => { stderr += b; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

// ---------------------------------------------------------------- the helper, driven directly
const HARNESS = String.raw`
$ErrorActionPreference = 'Stop'
. $env:HQ_T_LIB
$log = $env:HQ_T_LOG
function Log($msg) { "[$(Get-Date -Format o)] $msg" | Tee-Object -FilePath $log -Append }
$steps = @(
  @{ name = 'one'; args = @($env:HQ_T_STEP1, 'first'); timeoutS = 20 },
  @{ name = 'slow'; optional = $true; args = @($env:HQ_T_STEP2); timeoutS = 2 },
  @{ name = 'never'; args = @($env:HQ_T_STEP1, 'x'); timeoutS = 20 }
)
Start-RunRecord -DataDir $env:HQ_T_DATA -By 'nightly' -Steps $steps
$r1 = Invoke-PipelineStep -Step $steps[0] -LogSink ${'$'}{function:Log} -NodeExe $env:HQ_T_NODE
Write-Host ('R1=' + $r1.Status + ':' + $r1.Code)
$t = Get-Date
$r2 = Invoke-PipelineStep -Step $steps[1] -LogSink ${'$'}{function:Log} -NodeExe $env:HQ_T_NODE
Write-Host ('R2=' + $r2.Status)
Write-Host ('R2SECONDS=' + [int]((Get-Date) - $t).TotalSeconds)
Complete-RunRecord -State 'failed'
Write-Host 'DONE'
`.split('${\'$\'}').join('$');

test('a step\'s lines reach the log while the step is still running, a step over its limit is killed, and the record says so', { skip: SKIP }, async () => {
  const dir = tmp('pipe-steps-');
  const data = path.join(dir, 'data'); fs.mkdirSync(data);
  const log = path.join(dir, 'pipeline.log');
  const step1 = path.join(dir, 'step1.mjs');
  // prints "first <arg with spaces>", waits ~2.5 s, then prints "second"
  fs.writeFileSync(step1, "console.log('live-one ' + process.argv[2]); setTimeout(() => { console.log('live-two'); process.exit(0); }, 2500);");
  const step2 = path.join(dir, 'step2.mjs');
  fs.writeFileSync(step2, "console.log('hung-start'); setInterval(() => {}, 1000);");   // never ends by itself
  const script = path.join(dir, 'harness.ps1');
  fs.writeFileSync(script, HARNESS);
  const lib = path.join(here, 'pipeline-steps.ps1');
  let sawFirstWhileRunning = false;
  const r = await runPs(['-File', script], { HQ_T_LIB: lib, HQ_T_LOG: log, HQ_T_DATA: data, HQ_T_STEP1: step1, HQ_T_STEP2: step2, HQ_T_NODE: process.execPath }, (out) => {
    if (!sawFirstWhileRunning) {
      const text = readLog(log);
      if (text.includes('live-one') && !out.includes('R1=')) sawFirstWhileRunning = true;
    }
  });
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.ok(sawFirstWhileRunning, 'the first line was in the log before the step returned');
  const text = readLog(log);
  assert.match(text, /live-one first/);
  assert.match(text, /live-two/);
  assert.match(text, /hung-start/);
  assert.match(r.stdout, /R1=ok:0/);
  assert.match(r.stdout, /R2=timeout/);
  assert.ok(Number(/R2SECONDS=(\d+)/.exec(r.stdout)[1]) < 15, 'the hung step was killed near its 2 s limit, not left running');
  const rec = JSON.parse(fs.readFileSync(path.join(data, '.last-run.json'), 'utf8'));
  assert.equal(rec.v, 1);
  assert.equal(rec.by, 'nightly');
  assert.equal(rec.state, 'failed');
  assert.equal(rec.end, true);
  assert.match(rec.endedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.deepEqual(rec.steps.map((s) => [s.name, s.status]), [['one', 'ok'], ['slow', 'timeout'], ['never', 'pending']]);
  assert.equal(rec.steps[0].exit, 0);
  assert.equal(rec.steps[1].exit, null);
  assert.equal(rec.steps[1].timeoutSeconds, 2);
  assert.equal(rec.steps[1].optional, true);
  assert.ok(rec.steps[0].seconds >= 2);
  assert.deepEqual(Object.keys(rec.steps[0]).sort(), ['endedAt', 'exit', 'name', 'optional', 'seconds', 'startedAt', 'status', 'timeoutSeconds']);
  assert.equal(fs.readdirSync(data).filter((f) => f.includes('tmp-')).length, 0, 'no temp file left behind');
});

// ---------------------------------------------------------------- run-pipeline.ps1 itself, from a temp copy with stub steps
function pipelineSandbox() {
  const dir = tmp('pipe-run-');
  fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'collector'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'dashboard'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const reports = path.join(dir, 'reports'); fs.mkdirSync(reports);
  fs.copyFileSync(path.join(root, 'run-pipeline.ps1'), path.join(dir, 'run-pipeline.ps1'));
  for (const f of ['nightly-lock.ps1', 'pipeline-steps.ps1']) fs.copyFileSync(path.join(here, f), path.join(dir, 'tools', f));
  const stubEsm = "import path from 'node:path';\nconst n = path.basename(process.argv[1], '.mjs'); const fail = (process.env.HQ_T_FAIL || '').split(',').map((x) => x.split(':')).find((x) => x[0] === n);\n" +
    "console.log('stub ' + n); if (fail) { console.error('stub failure ' + n); process.exit(Number(fail[1] || 1)); }";
  for (const f of ['collector/collector.mjs', 'collector/spellbook.mjs', 'collector/pc-health.mjs', 'collector/github.mjs', 'collector/accounts.mjs', 'collector/assemble.mjs', 'collector/render.mjs', 'collector/weekly-narrator.mjs', 'dashboard/build-data.mjs']) {
    fs.writeFileSync(path.join(dir, f.replace('/', path.sep)), stubEsm);
  }
  return { dir, reports, data: path.join(dir, 'data'), runFile: path.join(dir, 'data', '.last-run.json') };
}
const runPipeline = (sb, extra = [], env = {}) =>
  runPs(['-File', path.join(sb.dir, 'run-pipeline.ps1'), '-ReportsDir', sb.reports, '-NoEnrich', '-Weekly', '-Date', '2026-01-02', ...extra], { HQ_NIGHTLY_LOCK_WAIT_S: '1', HQ_NIGHTLY_LOCK_POLL_S: '0.2', ...env });
const latestLog = (sb) => { const d = path.join(sb.dir, 'logs'); const f = fs.readdirSync(d).filter((x) => x.startsWith('pipeline-')).sort().pop(); return readLog(path.join(d, f)); };

test('run-pipeline: a normal run logs every step, records done with an end marker, and releases the lock', { skip: SKIP }, async () => {
  const sb = pipelineSandbox();
  const r = await runPipeline(sb);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const rec = JSON.parse(fs.readFileSync(sb.runFile, 'utf8'));
  assert.equal(rec.state, 'done');
  assert.equal(rec.end, true);
  assert.equal(rec.by, 'nightly');
  assert.deepEqual(rec.steps.map((s) => s.name), ['collector', 'spellbook', 'pc-health', 'github', 'accounts', 'assemble', 'render', 'weekly-narrator', 'bake']);
  assert.ok(rec.steps.every((s) => s.status === 'ok' && s.exit === 0 && s.timeoutSeconds > 0));
  const log = latestLog(sb);
  for (const n of ['collector', 'spellbook', 'pc-health', 'github', 'accounts', 'assemble', 'render', 'build-data']) assert.match(log, new RegExp('stub ' + n));
  assert.match(log, /WorkspaceHQ pipeline done/);
  assert.equal(fs.existsSync(path.join(sb.data, '.refresh.lock')), false);
});

test('run-pipeline: a failing optional step continues; a failing hard step ends the run with its exit code and a failed record', { skip: SKIP }, async () => {
  const sb = pipelineSandbox();
  const ok = await runPipeline(sb, ['-Force'], { HQ_T_FAIL: 'github:3' });
  assert.equal(ok.code, 0, ok.stderr + ok.stdout);
  const rec1 = JSON.parse(fs.readFileSync(sb.runFile, 'utf8'));
  assert.equal(rec1.state, 'done');
  assert.equal(rec1.steps.find((s) => s.name === 'github').status, 'failed');
  assert.equal(rec1.steps.find((s) => s.name === 'github').exit, 3);
  assert.match(latestLog(sb), /STEP FAILED \(optional, continuing\): github \(exit 3\)/);
  assert.match(latestLog(sb), /stub failure github/, 'stderr reaches the log too');

  const bad = await runPipeline(sb, ['-Force'], { HQ_T_FAIL: 'assemble:7' });
  assert.equal(bad.code, 7);
  const rec2 = JSON.parse(fs.readFileSync(sb.runFile, 'utf8'));
  assert.equal(rec2.state, 'failed');
  assert.equal(rec2.end, true);
  assert.deepEqual(rec2.steps.filter((s) => s.status === 'pending').map((s) => s.name), ['render', 'weekly-narrator', 'bake']);
  assert.equal(rec2.steps.find((s) => s.name === 'assemble').exit, 7);
  assert.equal(fs.existsSync(path.join(sb.data, '.refresh.lock')), false, 'the lock is released on a failed run');
});

test('run-pipeline: a run less than 3 minutes after a finished one is skipped and writes nothing; -Force runs; an older finish does not skip', { skip: SKIP }, async () => {
  const sb = pipelineSandbox();
  const done = (agoMs) => fs.writeFileSync(sb.runFile, JSON.stringify({ v: 1, by: 'nightly', startedAt: new Date(Date.now() - agoMs - 5000).toISOString(), updatedAt: new Date(Date.now() - agoMs).toISOString(), endedAt: new Date(Date.now() - agoMs).toISOString(), state: 'done', end: true, steps: [] }));
  done(60e3);
  const before = fs.readFileSync(sb.runFile, 'utf8');
  const skipped = await runPipeline(sb);
  assert.equal(skipped.code, 0, skipped.stderr + skipped.stdout);
  assert.match(latestLog(sb), /skipped: a scan finished \d+ s ago/);
  assert.doesNotMatch(latestLog(sb), /stub collector/);
  assert.equal(fs.readFileSync(sb.runFile, 'utf8'), before, 'a skipped run leaves the record exactly as it was');
  assert.equal(fs.existsSync(path.join(sb.data, '.refresh.lock')), false);

  const forced = await runPipeline(sb, ['-Force']);
  assert.equal(forced.code, 0, forced.stderr + forced.stdout);
  assert.notEqual(fs.readFileSync(sb.runFile, 'utf8'), before);

  done(10 * 60e3);
  const older = await runPipeline(sb);
  assert.equal(older.code, 0, older.stderr + older.stdout);
  assert.match(latestLog(sb), /stub collector/);
});

test('run-pipeline: a failed or unfinished earlier record never counts as a finished scan', { skip: SKIP }, async () => {
  const sb = pipelineSandbox();
  const stamp = new Date(Date.now() - 30e3).toISOString();
  fs.writeFileSync(sb.runFile, JSON.stringify({ v: 1, by: 'nightly', startedAt: stamp, updatedAt: stamp, endedAt: stamp, state: 'failed', end: true, steps: [] }));
  const r = await runPipeline(sb);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.match(latestLog(sb), /stub collector/);
  fs.writeFileSync(sb.runFile, '{ not json');
  const r2 = await runPipeline(sb);
  assert.equal(r2.code, 0, r2.stderr + r2.stdout);
});
