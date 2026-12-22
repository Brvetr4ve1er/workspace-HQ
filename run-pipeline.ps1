# WorkspaceHQ scan pipeline: collector -> (enrich) -> assemble -> render.
# Collector/assemble/render are pure Node over the local filesystem + git — no prompts,
# safe unattended. The LLM enrichment step (genuine completion% / build / tests / risk
# severity / insights) now runs BY DEFAULT, but degrades gracefully: enrich.mjs no-ops
# cleanly (exit 0) when the `claude` CLI isn't on PATH, so the deterministic pipeline is
# never blocked. Pass -NoEnrich to force the offline-only path.
#
#   .\run-pipeline.ps1 [-Date yyyy-MM-dd] [-ReportsDir <path>] [-NoEnrich] [-Force]
#
# Every step's output reaches the log as it is produced, each step has its own time limit (a hung step is
# killed with its children), and data/.last-run.json records per-step status and an end marker
# (tools/pipeline-steps.ps1, CONTRACT 2026-12-06). A run that would start less than 3 minutes after a
# finished one is skipped (the streak-day XP is paid once per scan); -Force overrides.

param(
  [string]$Date = (Get-Date -Format 'yyyy-MM-dd'),
  [string]$ReportsDir = 'C:\Users\ROG STRIX\Documents\VEEMO CORTEX\30_Areas\Workspace Status',
  [switch]$NoEnrich,  # skip the LLM enrichment step (stay fully offline/deterministic)
  [switch]$Weekly,    # force the weekly narrator (otherwise it only runs on Sundays)
  [switch]$Force      # run even when a scan finished less than 3 minutes ago
)

$ErrorActionPreference = 'Stop'
$scanDir   = $PSScriptRoot   # project root; relocatable (was .workspace-scan)
$collector = Join-Path $scanDir 'collector'
$logDir    = Join-Path $scanDir 'logs'
$stamp     = Get-Date -Format 'yyyy-MM-dd_HHmmss'
$log       = Join-Path $logDir "pipeline-$stamp.log"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

# Ensure node + npm global bin are on PATH under a Task Scheduler session.
$npmGlobal = 'C:\Users\ROG STRIX\AppData\Roaming\npm'
if ($env:Path -notlike "*$npmGlobal*") { $env:Path = "$npmGlobal;$env:Path" }

function Log($msg) { "[$(Get-Date -Format o)] $msg" | Tee-Object -FilePath $log -Append }

Log "WorkspaceHQ pipeline start (date=$Date)"

$latest = Join-Path $scanDir 'data\latest.json'
$mdOut  = Join-Path $ReportsDir "Workspace Status $Date.md"
# timeoutS = the step's own time limit in seconds; past it the step and its children are killed.
$steps = @( @{ name = 'collector'; args = @((Join-Path $collector 'collector.mjs')); timeoutS = 900 } )
# Spellbook catalog refresh: read-only discovery of skills/scripts/tasks/MCP into
# data/spellbook.json. Optional — a broken schtasks query must never block the scan.
$steps += @{ name = 'spellbook'; args = @((Join-Path $collector 'spellbook.mjs')); optional = $true; timeoutS = 120 }
# PC-health probe: unelevated Windows vitals into data/pc-health.json for Med-Bay.
# Optional — a slow/blocked WMI query must never hold up the scan.
$steps += @{ name = 'pc-health'; args = @((Join-Path $collector 'pc-health.mjs')); optional = $true; timeoutS = 240 }
# GitHub account snapshot through the owner's own gh login into data/github.json (gitignored).
# Optional — signed out / offline writes an honest state, never blocks the scan.
$steps += @{ name = 'github'; args = @((Join-Path $collector 'github.mjs')); optional = $true; timeoutS = 180 }
# Vercel + Supabase snapshot through the owner's own CLI logins into data/accounts.json (gitignored). Optional.
$steps += @{ name = 'accounts'; args = @((Join-Path $collector 'accounts.mjs')); optional = $true; timeoutS = 180 }
if (-not $NoEnrich) { $steps += @{ name = 'enrich'; args = @((Join-Path $collector 'enrich.mjs'), '--reports-dir', $ReportsDir); optional = $true; timeoutS = 540 } }
$steps += @{ name = 'assemble'; args = @((Join-Path $collector 'assemble.mjs'), '--date', $Date, '--reports-dir', $ReportsDir); timeoutS = 300 }
$steps += @{ name = 'render';   args = @((Join-Path $collector 'render.mjs'), '--in', $latest, '--out', $mdOut); timeoutS = 120 }
# Weekly Saga: Sundays (or forced via -Weekly, e.g. cast from the dashboard). Optional —
# a narrator hiccup must never block the scan; it degrades to a static recap without claude.
if ($Weekly -or (Get-Date).DayOfWeek -eq 'Sunday') {
  $steps += @{ name = 'weekly-narrator'; args = @((Join-Path $collector 'weekly-narrator.mjs'), '--reports-dir', $ReportsDir); optional = $true; timeoutS = 180 }
}
# Re-bake the app's data bundle (dashboard/data.js) so the window shows this scan even when the
# app was closed during it — before, only the running app re-baked, and a closed app reopened on
# days-old data. Optional: a failed bake leaves the previous bundle, never fails the scan.
$steps += @{ name = 'bake'; args = @((Join-Path $scanDir 'dashboard\build-data.mjs')); optional = $true; timeoutS = 180 }

# Refresh lock (data/.refresh.lock, shared with the app's Scan and the MCP): wait for a real holder, skip once if it stays; the app's own Scan is its parent and counts as inherited.
. (Join-Path $scanDir 'tools\nightly-lock.ps1')
. (Join-Path $scanDir 'tools\pipeline-steps.ps1')
$dataDir = Join-Path $scanDir 'data'
$lockState = Take-NightlyLock -DataDir $dataDir -Log ${function:Log}
if ($lockState -eq 'skipped') { exit 0 }
$runState = 'failed'
try {
# A scan that would start within 3 minutes of a finished one is skipped: the streak-day XP is paid once per scan.
# Nothing is written for a skipped run, so it cannot hide an earlier record.
if (-not $Force) {
  $recent = Test-RecentFinish -DataDir $dataDir -WithinS 180
  if ($recent) { Log "skipped: a scan finished $($recent.AgeS) s ago (under 3 minutes); pass -Force to run anyway"; $runState = 'skipped'; exit 0 }
}
Start-RunRecord -DataDir $dataDir -By $(if ($lockState -eq 'inherited') { 'app' } else { 'nightly' }) -Steps $steps
foreach ($s in $steps) {
  Heartbeat-NightlyLock
  Log "-> $($s.name)"
  $res = Invoke-PipelineStep -Step $s -LogSink ${function:Log} -Beat ${function:Heartbeat-NightlyLock}
  if ($res.Status -ne 'ok') {
    $why = if ($res.Status -eq 'timeout') { "timed out after $($s.timeoutS) s" } else { "exit $($res.Code)" }
    # Enrichment is a nice-to-have: if it crashes, assemble/render must still land a
    # fresh latest.json (last good enrichment.json carries forward). Only hard steps abort.
    if ($s.optional) { Log "STEP FAILED (optional, continuing): $($s.name) ($why)"; continue }
    Log "STEP FAILED: $($s.name) ($why)"
    if ($res.Status -eq 'timeout') { exit 124 }
    if ($null -eq $res.Code) { exit 1 }
    exit $res.Code
  }
}
$runState = 'done'

# Trim logs to 30 most recent.
Get-ChildItem $logDir -Filter 'pipeline-*.log' | Sort-Object LastWriteTime -Descending |
  Select-Object -Skip 30 | Remove-Item -Force -ErrorAction SilentlyContinue

Log "WorkspaceHQ pipeline done -> $ReportsDir\Workspace Status $Date.{json,md}"
} finally { if ($runState -ne 'skipped') { Complete-RunRecord -State $runState }; Release-NightlyLock }
