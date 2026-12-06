# PC-HEALTH gather — unelevated Windows probes → one JSON blob on stdout.
# Every probe is wrapped so a single failure degrades to null, never aborts.
# pc-health.mjs consumes this and does all thresholding/teaching/fixes.
# Nothing here needs admin; what only an elevated probe can read is left out
# (pc-health.mjs lists it as "not readable without admin" instead of guessing).
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'

function Try-Val($block, $default = $null) { try { & $block } catch { $default } }
# HQ_PC_TRACE=1 prints how long each probe took (stderr), to keep the scan inside its time limit
$__sw = [Diagnostics.Stopwatch]::StartNew()
function Mark($what) { if ($env:HQ_PC_TRACE) { [Console]::Error.WriteLine(('{0,6} ms  {1}' -f $__sw.ElapsedMilliseconds, $what)) } }

# --- MEMORY (first, before any folder sizing, so the scan's own load is not what is measured) ---
# Three samples of the performance counters, 0.7 s apart; pc-health.mjs takes the median.
# Available MBytes counts the standby cache Windows can hand back at once, which is the honest pressure number.
$memSamples = @()
for ($i = 0; $i -lt 3; $i++) {
  $p = Try-Val { Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory | Select-Object -First 1 }
  if ($p) { $memSamples += [PSCustomObject]@{ availMB = [double]$p.AvailableMBytes; commitPct = [double]$p.PercentCommittedBytesInUse } }
  if ($i -lt 2) { Start-Sleep -Milliseconds 700 }
}
Mark 'memory samples'

# --- CPU ------------------------------------------------------------------
$cpu = Try-Val { Get-CimInstance Win32_Processor }
$cpuLoad = Try-Val { [int](($cpu | Measure-Object -Property LoadPercentage -Average).Average) } 0
$cpuName = Try-Val { ($cpu | Select-Object -First 1).Name.Trim() } 'Unknown CPU'
$cpuCores = Try-Val { ($cpu | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum } 0
$cpuMHz = Try-Val { [int]($cpu | Select-Object -First 1).MaxClockSpeed } $null

Mark 'cpu'
# --- RAM ------------------------------------------------------------------
$os = Try-Val { Get-CimInstance Win32_OperatingSystem }
$memTotalKB = Try-Val { [double]$os.TotalVisibleMemorySize } 0
$memFreeKB  = Try-Val { [double]$os.FreePhysicalMemory } 0

Mark 'ram'
# --- GPUs -----------------------------------------------------------------
# WMI's AdapterRAM is a 32-bit field: every card with 4 GB or more reads as ~4 GB.
# The display-class registry key carries the real 64-bit size (qwMemorySize).
$regVram = @{}
Try-Val {
  Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' |
    Where-Object { $_.DriverDesc } |
    ForEach-Object {
      $q = $_.'HardwareInformation.qwMemorySize'
      if ($q -is [array]) { $q = [BitConverter]::ToUInt64([byte[]]$q, 0) }
      if ($q) { $regVram[$_.DriverDesc.Trim()] = [double]$q }
    }
}
$gpus = @(Try-Val {
  Get-CimInstance Win32_VideoController | ForEach-Object {
    $name = $_.Name.Trim()
    $bytes = if ($regVram.ContainsKey($name)) { $regVram[$name] } else { [double]$_.AdapterRAM }
    [PSCustomObject]@{
      name = $name
      vramGB = [math]::Round($bytes / 1GB, 1)
      vramSource = if ($regVram.ContainsKey($name)) { 'registry' } else { 'wmi' }
      driverDate = Try-Val { $_.DriverDate.ToString('yyyy-MM-dd') } $null
      driverDays = Try-Val { [int]((Get-Date) - $_.DriverDate).TotalDays } $null
      width = $_.CurrentHorizontalResolution
      height = $_.CurrentVerticalResolution
      hz = $_.CurrentRefreshRate
    }
  }
} @())

# Live NVIDIA telemetry (nvidia-smi ships with the driver; absent on AMD/Intel-only machines)
$gpuLive = Try-Val {
  $smi = Get-Command nvidia-smi -ErrorAction Stop
  $line = & $smi.Source --query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw,power.limit,clocks.gr,pstate --format=csv,noheader,nounits 2>$null | Select-Object -First 1
  if (-not $line) { return $null }
  $f = $line -split ',\s*'
  $n = { param($s) $v = 0.0; if ([double]::TryParse(($s -replace '[^\d\.]', ''), [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$v)) { $v } else { $null } }
  [PSCustomObject]@{
    name = $f[0].Trim(); tempC = & $n $f[1]; loadPct = & $n $f[2]
    memUsedMB = & $n $f[3]; memTotalMB = & $n $f[4]
    powerW = & $n $f[5]; powerLimitW = & $n $f[6]; clockMHz = & $n $f[7]; pstate = $f[8].Trim()
  }
} $null

Mark 'gpus'
# --- What is using the machine right now ----------------------------------
$topRam = @(Try-Val {
  Get-Process | Group-Object ProcessName | ForEach-Object {
    [PSCustomObject]@{ name = $_.Name; count = $_.Count; mb = [int][math]::Round(($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB) }
  } | Sort-Object mb -Descending | Select-Object -First 6
} @())
$topCpu = @(Try-Val {
  Get-CimInstance Win32_PerfFormattedData_PerfProc_Process |
    Where-Object { $_.Name -notin '_Total', 'Idle' -and $_.PercentProcessorTime -gt 0 } |
    ForEach-Object { [PSCustomObject]@{ name = ($_.Name -replace '#\d+$', ''); pct = [double]$_.PercentProcessorTime } } |
    Group-Object name | ForEach-Object { [PSCustomObject]@{ name = $_.Name; pct = ($_.Group | Measure-Object pct -Sum).Sum } } |
    Sort-Object pct -Descending | Select-Object -First 5
} @())

Mark 'top procs'
# --- DISK (system drive) --------------------------------------------------
$sys = Try-Val { Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$($env:SystemDrive)'" }
$diskFreeGB  = Try-Val { [math]::Round([double]$sys.FreeSpace / 1GB, 1) } 0
$diskTotalGB = Try-Val { [math]::Round([double]$sys.Size / 1GB, 1) } 0
$diskCount = Try-Val { (Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Measure-Object).Count } 1
$storage = @(Try-Val {
  Get-PhysicalDisk | ForEach-Object {
    [PSCustomObject]@{ name = $_.FriendlyName; media = [string]$_.MediaType; bus = [string]$_.BusType; health = [string]$_.HealthStatus; sizeGB = [math]::Round([double]$_.Size / 1GB) }
  }
} @())

Mark 'disk+storage'
# Where the space went: robocopy /L lists without copying and totals bytes fast.
# Top-level folders of the user profile, plus the children of AppData\Local
# (caches, WSL/Docker disks, browser profiles live there). Time-boxed.
function Size-Of($dir, $extra = @()) {
  $out = robocopy $dir NULL /L /S /NJH /BYTES /NFL /NDL /XJ /R:0 /W:0 /MT:16 @extra 2>$null
  $line = ($out | Select-String -Pattern '^\s*Bytes\s*:' | Select-Object -First 1).Line
  if (-not $line) { return $null }
  # the Bytes row reads: Total, Copied, Skipped, ... With /L and a filter (/MINAGE) only the Copied column is what matched
  $cols = @(($line -split ':', 2)[1].Trim() -split '\s+')
  $num = if ($extra.Count -gt 0 -and $cols.Count -gt 1) { $cols[1] } else { $cols[0] }
  [double]$num
}
$hogBudget = [Diagnostics.Stopwatch]::StartNew()
$hogPartial = $false
# batch 12: the folders that usually hold the space are sized FIRST, as fixed rows, so a time-out can never hide them
$fixedDirs = @(
  [PSCustomObject]@{ FullName = $env:LOCALAPPDATA },
  [PSCustomObject]@{ FullName = $env:APPDATA },
  [PSCustomObject]@{ FullName = $env:ProgramFiles },
  [PSCustomObject]@{ FullName = $env:SystemRoot }
) | Where-Object { $_.FullName }
# (Try-Val runs its block in a child scope, so each call returns its list instead of appending)
$notLink = { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) }
$hogDirs = @(
  @(Try-Val { Get-ChildItem -LiteralPath $env:USERPROFILE -Directory -Force | Where-Object $notLink | Where-Object { $_.Name -ne 'AppData' } } @()) +
  @(Try-Val { Get-ChildItem -LiteralPath $env:LOCALAPPDATA -Directory -Force | Where-Object $notLink } @())
)
# Sizing every folder takes ~30 s, so pc-health.mjs caches the result and sets
# HQ_PC_SKIP_HOGS=1 while that cache is fresh (hogs = $null then means "not measured this run").
$hogs = @()
$hogsMeasured = -not $env:HQ_PC_SKIP_HOGS
if (-not $hogsMeasured) { $hogDirs = @(); $fixedDirs = @() }
# AppData\Local and \Roaming contain their own children: those are listed too, but the fixed rows are the totals
foreach ($d in $fixedDirs) {
  if ($hogBudget.Elapsed.TotalSeconds -gt 75) { $hogPartial = $true; break }
  $b = Size-Of $d.FullName
  if ($b -ne $null) { $hogs += [PSCustomObject]@{ path = $d.FullName; gb = [math]::Round($b / 1GB, 1); fixed = $true } }
}
foreach ($d in $hogDirs) {
  if ($hogBudget.Elapsed.TotalSeconds -gt 75) { $hogPartial = $true; break }
  $b = Size-Of $d.FullName
  if ($b -ne $null -and $b -ge 256MB) { $hogs += [PSCustomObject]@{ path = $d.FullName; gb = [math]::Round($b / 1GB, 1); fixed = $false } }
}
$hogs = @($hogs)
$recycleGB = Try-Val { [math]::Round([double]((New-Object -ComObject Shell.Application).NameSpace(10).Items() | Measure-Object -Property Size -Sum).Sum / 1GB, 2) } $null

Mark 'hogs'
# --- STARTUP --------------------------------------------------------------
# Win32_StartupCommand still lists entries the owner switched off in Task Manager. The switch lives in StartupApproved
# (first byte: 02/06 enabled, 03/07 disabled); pc-health.mjs does the join, here only the raw facts are read.
$startupCommands = @(Try-Val { Get-CimInstance Win32_StartupCommand | ForEach-Object { [PSCustomObject]@{ name = [string]$_.Name; location = [string]$_.Location } } } @())
$startupApproved = @()
foreach ($scope in @(@('hkcu', 'HKCU:'), @('hklm', 'HKLM:'))) {
  foreach ($kind in @('Run', 'Run32', 'StartupFolder')) {
    $key = $scope[1] + '\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\' + $kind
    Try-Val {
      $props = Get-ItemProperty -LiteralPath $key
      foreach ($pr in $props.PSObject.Properties) {
        if ($pr.Name -like 'PS*') { continue }
        $v = $pr.Value
        if ($v -is [byte[]] -and $v.Length -gt 0) { $script:startupApproved += [PSCustomObject]@{ scope = $scope[0]; kind = $(if ($kind -eq 'StartupFolder') { 'folder' } else { 'run' }); name = [string]$pr.Name; flag = [int]$v[0] } }
      }
    }
  }
}
$startupItems = @($startupCommands | ForEach-Object { $_.name } | Sort-Object -Unique)
$startupCount = $startupItems.Count

Mark 'startup'
# --- UPDATES (days since most recent hotfix) ------------------------------
$lastHotfix = Try-Val { (Get-HotFix | Where-Object { $_.InstalledOn } | Sort-Object InstalledOn -Descending | Select-Object -First 1).InstalledOn }
$updateDays = Try-Val { [int][math]::Floor(((Get-Date) - $lastHotfix).TotalDays) } $null
$rebootPending = Try-Val {
  (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') -or
  (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending')
} $null

Mark 'updates'
# --- TEMP debt ------------------------------------------------------------
# Total and "older than 7 days" (robocopy /MINAGE:7). A root that cannot be read is NAMED, not counted as 0.
$tempUnreadable = @()
$tempBytes = 0.0
$tempOldBytes = 0.0
foreach ($p in (@($env:TEMP, "$env:SystemRoot\Temp") | Select-Object -Unique)) {
  $b = Try-Val { Size-Of $p } $null
  $o = Try-Val { Size-Of $p @('/MINAGE:7') } $null
  if ($b -eq $null) { $tempUnreadable += ($p -replace [regex]::Escape($env:USERPROFILE), '~'); continue }
  $tempBytes += $b
  if ($o -ne $null) { $tempOldBytes += $o }
}
$tempGB = [math]::Round([double]$tempBytes / 1GB, 2)
$tempOldGB = [math]::Round([double]$tempOldBytes / 1GB, 2)

Mark 'temp'
# --- NETWORK --------------------------------------------------------------
$pingMs = Try-Val { [int](Test-Connection -ComputerName 1.1.1.1 -Count 2 -ErrorAction Stop | Measure-Object -Property ResponseTime -Average).Average } $null
$net = Try-Val {
  $a = Get-NetAdapter | Where-Object Status -eq 'Up' | Sort-Object { $_.ReceiveLinkSpeed } -Descending | Select-Object -First 1
  if ($a) { [PSCustomObject]@{ adapter = $a.InterfaceDescription; wireless = ($a.MediaType -match '802\.11'); linkMbps = [math]::Round([double]$a.ReceiveLinkSpeed / 1e6) } }
} $null

Mark 'network'
# --- POWER ----------------------------------------------------------------
$battRow = Try-Val { Get-CimInstance Win32_Battery | Select-Object -First 1 }
$batt = Try-Val { $battRow.EstimatedChargeRemaining } $null
# BatteryStatus 2 = on AC; the run-time estimate is 71582788 (= "unknown") while plugged in
$plugged = Try-Val { if ($battRow) { [int]$battRow.BatteryStatus -eq 2 -or [int]$battRow.BatteryStatus -ge 6 } else { $null } } $null
$runtimeMin = Try-Val { $r = [int]$battRow.EstimatedRunTime; if ($r -gt 0 -and $r -lt 6000) { $r } else { $null } } $null
# Full-charge capacity versus design: the only honest wear reading Windows gives without admin (root\wmi)
$battFullmWh = Try-Val { [double](Get-CimInstance -Namespace root\wmi -ClassName BatteryFullChargedCapacity | Select-Object -First 1).FullChargedCapacity } $null
$battDesignmWh = Try-Val { [double](Get-CimInstance -Namespace root\wmi -ClassName BatteryStaticData | Select-Object -First 1).DesignedCapacity } $null
$powerPlan = Try-Val { $l = powercfg /getactivescheme; if ($l -match '\(([^)]+)\)') { $Matches[1] } else { $null } } $null

Mark 'power'
# --- UPTIME ---------------------------------------------------------------
$uptimeHrs = Try-Val { [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1) } $null

# the discrete NVIDIA adapter by name when there is one (sorting by VRAM flips between adapters); else the biggest
$primary = $gpus | Where-Object { $_.name -match 'nvidia' } | Select-Object -First 1
if (-not $primary) { $primary = $gpus | Sort-Object vramGB -Descending | Select-Object -First 1 }

[PSCustomObject]@{
  cpuLoad = $cpuLoad; cpuName = $cpuName; cpuCores = $cpuCores; cpuMHz = $cpuMHz
  memTotalKB = $memTotalKB; memFreeKB = $memFreeKB; memSamples = $memSamples
  gpuName = if ($primary) { $primary.name } else { 'Unknown GPU' }
  gpuVramGB = if ($primary) { $primary.vramGB } else { 0 }
  gpuDriverDate = if ($primary) { $primary.driverDate } else { $null }
  gpuDriverDays = if ($primary) { $primary.driverDays } else { $null }
  gpus = $gpus; gpuLive = $gpuLive
  topRam = $topRam; topCpu = $topCpu
  diskFreeGB = $diskFreeGB; diskTotalGB = $diskTotalGB; diskCount = $diskCount
  storage = $storage; hogs = if ($hogsMeasured) { $hogs } else { $null }; hogsPartial = $hogPartial; recycleGB = $recycleGB
  startupCount = $startupCount; startupItems = $startupItems; startupCommands = $startupCommands; startupApproved = $startupApproved
  updateDays = $updateDays; rebootPending = $rebootPending
  tempGB = $tempGB; tempOldGB = $tempOldGB; tempUnreadable = $tempUnreadable
  pingMs = $pingMs; net = $net
  battery = $batt; plugged = $plugged; runtimeMin = $runtimeMin; powerPlan = $powerPlan; battFullmWh = $battFullmWh; battDesignmWh = $battDesignmWh
  uptimeHrs = $uptimeHrs
} | ConvertTo-Json -Compress -Depth 5
