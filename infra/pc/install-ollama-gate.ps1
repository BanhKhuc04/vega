<#
  The Ollama gate (ollama_gate.py, docs/security.md 10d) as a Scheduled Task instead of a Startup shortcut (stability review
  P1 #13): it starts at sign-in, is started again a minute after it fails, and is checked every 5 minutes, so a gate that
  died no longer leaves private AI off until the next sign-in. No admin needed.

    powershell -ExecutionPolicy Bypass -File infra\pc\install-ollama-gate.ps1 -DryRun     # show what it would do, change nothing
    powershell -ExecutionPolicy Bypass -File infra\pc\install-ollama-gate.ps1             # install / update, start now
    powershell -ExecutionPolicy Bypass -File infra\pc\install-ollama-gate.ps1 -Uninstall  # stop and remove the task

  Python, the script and its two addresses come from the old shortcut "VEGA Ollama gate.lnk" in Startup when it is there
  (it is removed once the task is in place), else pass -Script, -PcIp and -AllowIp (and -Python if pythonw is not on PATH).
  The task runs the gate from where it lies (E:\Home Lab\Ollama\gate on the owner's PC, with gate.token beside it); it never
  copies the repo's file over it. Log: ollama-gate.log beside the script.
#>
param(
  [switch]$DryRun,
  [switch]$Uninstall,
  [string]$Python,
  [string]$Script,
  [string]$PcIp,
  [string[]]$AllowIp
)
$ErrorActionPreference = 'Stop'
$task = 'VEGA Ollama gate'
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'VEGA Ollama gate.lnk'

function Invoke-Step([string]$what, [scriptblock]$do) {
  if ($DryRun) { Write-Host "[dry-run] $what" } else { & $do }
}

# a gate started by the shortcut or an older task: it holds port 11434, and a second copy exits at once
function Stop-OldGate {
  Get-CimInstance Win32_Process -Filter "Name = 'pythonw.exe' OR Name = 'python.exe'" |
    Where-Object { $_.CommandLine -like '*ollama_gate.py*' } |
    ForEach-Object { $p = $_; Invoke-Step "stop the running gate (pid $($p.ProcessId))" { Stop-Process -Id $p.ProcessId -Force } }
}

if ($Uninstall) {
  Invoke-Step "stop and remove the task '$task'" {
    Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  }
  Stop-OldGate
  Write-Host "Removed '$task'. Private AI from the Pi stays off until the gate runs again (run this script without -Uninstall)."
  return
}

# what the shortcut ran: pythonw "<script>" <PC address> <allowed address> ...
if (Test-Path $lnk) {
  $old = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
  $words = [regex]::Matches($old.Arguments, '"[^"]*"|\S+') | ForEach-Object { $_.Value.Trim('"') }
  if (-not $Python) { $Python = $old.TargetPath }
  if (-not $Script -and $words.Count -ge 1) { $Script = $words[0] }
  if (-not $PcIp -and $words.Count -ge 2) { $PcIp = $words[1] }
  if (-not $AllowIp -and $words.Count -ge 3) { $AllowIp = $words[2..($words.Count - 1)] }
  Write-Host "Read the old shortcut: $lnk"
}
if (-not $Python) { $Python = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source }
$ip = '^\d{1,3}(\.\d{1,3}){3}$'
if (-not $Python -or -not (Test-Path $Python)) { throw "pythonw.exe not found: pass -Python <path to pythonw.exe>" }
if (-not $Script -or -not (Test-Path $Script)) { throw "ollama_gate.py not found: pass -Script <path>" }
if ($PcIp -notmatch $ip) { throw "the PC's Tailscale address is missing or not an IPv4 address: pass -PcIp 100.x.y.z" }
if (-not $AllowIp -or ($AllowIp | Where-Object { $_ -notmatch $ip })) { throw "allowed addresses missing or not IPv4: pass -AllowIp <Pi 4 Tailscale IP>" }
if ($PcIp -eq '0.0.0.0') { throw "the gate never listens on 0.0.0.0" }
$Script = (Resolve-Path $Script).Path
$dir = Split-Path -Parent $Script
$arguments = "`"$Script`" $PcIp $($AllowIp -join ' ')"

# at sign-in, then every 5 minutes: a run while the gate is up is ignored (IgnoreNew), one after it died starts it again.
# RestartCount covers a crash in between (the gate exits non-zero), as for the VEGA pc-agent task.
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$trigger.Repetition = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)).Repetition
$action = New-ScheduledTaskAction -Execute $Python -Argument $arguments -WorkingDirectory $dir
# Priority 4 = normal CPU and disk priority. The default 7 is below normal: on a busy PC pc-agent's task had not loaded
# after 10 minutes at 7, and took 52 s at 4 (PR #270).
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -Priority 4

Write-Host "Task '$task': $Python $arguments (in $dir), at sign-in of $env:USERNAME and every 5 min, restart 1 min after a failure"
Invoke-Step "register the task '$task'" {
  Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings `
    -Description 'VEGA: lets only the Pi 4 through to Ollama on 127.0.0.1 (infra/pc/ollama_gate.py)' -Force | Out-Null
}
Stop-OldGate
Invoke-Step "start the task '$task'" { Start-ScheduledTask -TaskName $task }
if (Test-Path $lnk) { Invoke-Step "remove the old shortcut $lnk" { Remove-Item $lnk } }
if ($DryRun) { Write-Host 'Dry run: nothing was changed.'; return }
Start-Sleep -Seconds 3
$state = (Get-ScheduledTask -TaskName $task).State
Write-Host "Installed '$task' ($state). Check: Get-Content '$dir\ollama-gate.log' -Tail 5 (expect 'listening on $PcIp`:11434')."
