<#
  pc-agent on Windows: a private Python environment, then a task that starts it (hidden) when you sign in.

    powershell -ExecutionPolicy Bypass -File pc-agent\install-windows.ps1              # install / update, start now
    powershell -ExecutionPolicy Bypass -File pc-agent\install-windows.ps1 -Uninstall   # stop and remove the task

  Settings: pc-agent\.env (copy .env.example). Log: pc-agent\agent.log.
#>
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$task = 'VEGA pc-agent'
$lnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'VEGAS.lnk'

if ($Uninstall) {
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  if (Test-Path $lnk) { Remove-Item $lnk }
  Write-Host "Removed the task '$task'. The folder pc-agent\.venv can be deleted by hand."
  return
}

$venv = Join-Path $here '.venv'
if (-not (Test-Path "$venv\Scripts\python.exe")) {
  Write-Host 'Creating pc-agent\.venv ...'
  py -3 -m venv $venv
}
& "$venv\Scripts\python.exe" -m pip install --quiet --upgrade pip
& "$venv\Scripts\python.exe" -m pip install --quiet -r (Join-Path $here 'requirements.txt')
& "$venv\Scripts\python.exe" -m pip install --quiet --no-deps openwakeword==0.6.0  # see requirements.txt
# speech to text on this PC, never the cloud (docs/stt-local.md): Whisper on the GPU, Zipformer on the CPU. ~3 GB, next to the repo
& "$venv\Scripts\python.exe" -m pip install --quiet --no-cache-dir faster-whisper nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*" sherpa-onnx
$models = Join-Path $here 'models'
if (-not (Test-Path "$models\whisper")) {
  & "$venv\Scripts\python.exe" -c "import sys; from huggingface_hub import snapshot_download; snapshot_download('mobiuslabsgmbh/faster-whisper-large-v3-turbo', local_dir=sys.argv[1])" "$models\whisper"
}
if (-not (Test-Path "$models\stt-vi")) {
  $zf = 'sherpa-onnx-zipformer-vi-30M-int8-2026-02-09'
  Invoke-WebRequest "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$zf.tar.bz2" -OutFile "$models\$zf.tar.bz2"
  tar -xjf "$models\$zf.tar.bz2" -C $models
  Rename-Item "$models\$zf" 'stt-vi'
  Remove-Item "$models\$zf.tar.bz2"
}
if (-not (Test-Path (Join-Path $here '.env'))) { Copy-Item (Join-Path $here '.env.example') (Join-Path $here '.env') }

# pythonw: no console window; the agent writes pc-agent\agent.log instead
$action = New-ScheduledTaskAction -Execute "$venv\Scripts\pythonw.exe" -Argument "`"$here\main.py`"" -WorkingDirectory $here
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
# Priority 4: the default 7 runs it below normal with low disk priority; on a busy PC it had not loaded after 10 minutes, against 52 s at 4
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -Priority 4
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Description 'VEGA: wake word on this PC (docs/decisions/0009)' -Force | Out-Null

# the way back after "Thoat" in the tray menu: Start, type VEGAS. It runs the same task, so there is never a second copy
$ico = Join-Path $venv 'vegas.ico'
& "$venv\Scripts\python.exe" -c "import sys; from PIL import Image; Image.open(sys.argv[1]).save(sys.argv[2])" (Join-Path $here '..\dashboard\public\icon-512.png') $ico
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath = "$env:WINDIR\System32\schtasks.exe"
$s.Arguments = "/run /tn `"$task`""
$s.WindowStyle = 7  # minimised: no console over the screen
if (Test-Path $ico) { $s.IconLocation = $ico }
$s.Save()

Start-ScheduledTask -TaskName $task
Write-Host "Installed and started '$task'. It starts again at every sign-in. Log: $here\agent.log"
