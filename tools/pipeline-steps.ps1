# tools/pipeline-steps.ps1 - the run record, live step logging, per-step time limits and the scan gap for run-pipeline.ps1.
# Dot-source it:   . (Join-Path $scanDir 'tools\pipeline-steps.ps1')
#
#   Start-RunRecord -DataDir <dir> -By nightly|app -Steps <hashtable[]>   writes data/.last-run.json (state running, every step pending)
#   Invoke-PipelineStep -Step <hashtable> -LogSink <scriptblock> [-NodeExe node] [-Beat <scriptblock>]
#                                                                          runs `node <args>` hidden, writes each output line to the log AS IT ARRIVES,
#                                                                          kills the whole process tree at Step.timeoutS, records the step.
#                                                                          returns @{ Status = 'ok'|'failed'|'timeout'; Code = <int or $null> }
#   Complete-RunRecord -State done|failed                                   writes the end marker (end = true, endedAt); safe to call always
#   Test-RecentFinish -DataDir <dir> [-WithinS 180]                         -> $null, or @{ AgeS; EndedAt } when the last run finished state 'done' less than WithinS ago
#
# Record shape (docs/sync/CONTRACT.md 2026-12-06): { v, by, startedAt, updatedAt, endedAt, state, end, steps:[{ name, optional, status,
# startedAt, endedAt, exit, seconds, timeoutSeconds }] }. UTC ISO with Z. Names and numbers only. Written atomically (tmp then replace).
# A run that is skipped never calls these, so it cannot hide an earlier record. Nothing here throws out of its function.

$script:RunFile  = $null
$script:Run      = $null
$script:RunSaved = [DateTime]::MinValue

function Get-RunStamp {
  [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", [Globalization.CultureInfo]::InvariantCulture)
}

function Save-RunRecord {
  $tmp = $null
  try {
    if (-not $script:Run -or -not $script:RunFile) { return }
    $script:Run.updatedAt = Get-RunStamp
    $json = $script:Run | ConvertTo-Json -Depth 6 -Compress
    $tmp = "$($script:RunFile).tmp-$PID"
    [IO.File]::WriteAllText($tmp, $json, (New-Object Text.UTF8Encoding($false)))
    if (Test-Path -LiteralPath $script:RunFile) { [IO.File]::Replace($tmp, $script:RunFile, [NullString]::Value) }
    else { [IO.File]::Move($tmp, $script:RunFile) }
    $tmp = $null
    $script:RunSaved = [DateTime]::UtcNow
  } catch { }
  finally { if ($tmp) { try { [IO.File]::Delete($tmp) } catch { } } }
}

function Start-RunRecord {
  param([string]$DataDir, [string]$By = 'nightly', $Steps)
  try {
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    $script:RunFile = Join-Path $DataDir '.last-run.json'
    $list = @()
    foreach ($s in @($Steps)) {
      $to = 900; if ($s.timeoutS) { $to = [int]$s.timeoutS }
      $list += [ordered]@{ name = [string]$s.name; optional = [bool]$s.optional; status = 'pending'; startedAt = $null; endedAt = $null; exit = $null; seconds = $null; timeoutSeconds = $to }
    }
    $now = Get-RunStamp
    $script:Run = [ordered]@{ v = 1; by = $By; startedAt = $now; updatedAt = $now; endedAt = $null; state = 'running'; end = $false; steps = $list }
    Save-RunRecord
  } catch { $script:Run = $null }
}

function Get-RunStep([string]$Name) {
  if (-not $script:Run) { return $null }
  foreach ($r in $script:Run.steps) { if ($r.name -eq $Name) { return $r } }
  return $null
}

function Write-StepLog($Sink, [string]$Message) {
  try { if ($Sink) { & $Sink $Message | ForEach-Object { Write-Host $_ } } else { Write-Host $Message } } catch { }
}

# Quote one argument for a Start-Process argument line (paths here hold spaces).
function ConvertTo-ArgText([string]$a) {
  if ($a -match '[\s"]') { return '"' + ($a -replace '"', '\"') + '"' }
  return $a
}

# Read what a redirected output file has gained since $State.Pos and write whole lines to the log. -Flush also writes a last unterminated line.
function Read-NewLines($State, $Sink, [switch]$Flush) {
  try {
    $fs = New-Object IO.FileStream($State.Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    try {
      if ($fs.Length -le $State.Pos) { return }
      [void]$fs.Seek($State.Pos, [IO.SeekOrigin]::Begin)
      $buf = New-Object byte[] ([int]($fs.Length - $State.Pos))
      $n = $fs.Read($buf, 0, $buf.Length)
      $end = -1
      for ($i = $n - 1; $i -ge 0; $i--) { if ($buf[$i] -eq 10) { $end = $i; break } }
      if ($end -lt 0 -and -not $Flush) { return }
      $take = if ($end -ge 0) { $end + 1 } else { $n }
      if ($Flush) { $take = $n }
      $text = [Text.Encoding]::UTF8.GetString($buf, 0, $take)
      $State.Pos += $take
      foreach ($line in ($text -split "`r?`n")) { if ($line.Length -gt 0) { Write-StepLog $Sink ('   ' + $line) } }
    } finally { $fs.Dispose() }
  } catch { }
}

function Invoke-PipelineStep {
  param($Step, [scriptblock]$LogSink, [string]$NodeExe = 'node', [scriptblock]$Beat)
  $rec = Get-RunStep ([string]$Step.name)
  $started = [DateTime]::UtcNow
  if ($rec) { $rec.status = 'running'; $rec.startedAt = Get-RunStamp; Save-RunRecord }
  $timeoutS = 900; if ($Step.timeoutS) { $timeoutS = [int]$Step.timeoutS }
  $tag = [Guid]::NewGuid().ToString('N').Substring(0, 8)
  $outF = Join-Path ([IO.Path]::GetTempPath()) "hq-step-$PID-$tag.out"
  $errF = Join-Path ([IO.Path]::GetTempPath()) "hq-step-$PID-$tag.err"
  $status = 'failed'; $code = $null; $p = $null
  try {
    $exe = $NodeExe
    try { $found = (Get-Command $NodeExe -ErrorAction Stop | Select-Object -First 1).Source; if ($found) { $exe = $found } } catch { }
    $argLine = (@($Step.args) | ForEach-Object { ConvertTo-ArgText ([string]$_) }) -join ' '
    $p = Start-Process -FilePath $exe -ArgumentList $argLine -RedirectStandardOutput $outF -RedirectStandardError $errF -WindowStyle Hidden -PassThru
    $null = $p.Handle   # keeps ExitCode readable after the process ends
    $o = @{ Path = $outF; Pos = 0L }; $e = @{ Path = $errF; Pos = 0L }
    $timedOut = $false
    $lastBeat = [DateTime]::UtcNow
    while (-not $p.HasExited) {
      Read-NewLines $o $LogSink; Read-NewLines $e $LogSink
      $now = [DateTime]::UtcNow
      if (($now - $started).TotalSeconds -ge $timeoutS) { $timedOut = $true; break }
      if (($now - $lastBeat).TotalSeconds -ge 30) { $lastBeat = $now; if ($Beat) { try { & $Beat } catch { } }; Save-RunRecord }
      Start-Sleep -Milliseconds 250
    }
    if ($timedOut) {
      try { & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null } catch { }
      [void]$p.WaitForExit(10000)
      Read-NewLines $o $LogSink -Flush; Read-NewLines $e $LogSink -Flush
      $status = 'timeout'
    } else {
      $p.WaitForExit()
      Read-NewLines $o $LogSink -Flush; Read-NewLines $e $LogSink -Flush
      $code = $p.ExitCode
      $status = if ($code -eq 0) { 'ok' } else { 'failed' }
    }
  } catch {
    Write-StepLog $LogSink ("   step could not run: " + $_.Exception.Message)
    $status = 'failed'
  } finally {
    foreach ($f in @($outF, $errF)) { try { if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue } } catch { } }
  }
  if ($rec) {
    $rec.status = $status; $rec.endedAt = Get-RunStamp; $rec.exit = $code
    $rec.seconds = [int][Math]::Round(([DateTime]::UtcNow - $started).TotalSeconds)
    Save-RunRecord
  }
  return @{ Status = $status; Code = $code }
}

function Complete-RunRecord {
  param([string]$State = 'failed')
  try {
    if (-not $script:Run -or $script:Run.end) { return }
    $script:Run.state = $State; $script:Run.end = $true; $script:Run.endedAt = Get-RunStamp
    foreach ($r in $script:Run.steps) { if ($r.status -eq 'running') { $r.status = 'failed'; $r.endedAt = Get-RunStamp } }
    Save-RunRecord
  } catch { }
}

function Test-RecentFinish {
  param([string]$DataDir, [int]$WithinS = 180)
  try {
    $file = Join-Path $DataDir '.last-run.json'
    if (-not (Test-Path -LiteralPath $file)) { return $null }
    $rec = [IO.File]::ReadAllText($file) | ConvertFrom-Json -ErrorAction Stop
    if (-not $rec -or $rec.state -ne 'done' -or $rec.end -ne $true) { return $null }
    $t = $rec.endedAt
    if ($t -is [DateTime]) { $t = $t.ToUniversalTime() }
    else { $t = [DateTime]::Parse([string]$t, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal) }
    $age = ([DateTime]::UtcNow - $t).TotalSeconds
    if ($age -ge 0 -and $age -lt $WithinS) { return @{ AgeS = [int][Math]::Floor($age); EndedAt = $t } }
    return $null
  } catch { return $null }
}
