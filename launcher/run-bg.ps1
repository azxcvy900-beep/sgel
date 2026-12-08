$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Global\RaqeebWhatsAppMonitorServer', [ref]$createdNew)
if (-not $createdNew) {
  exit 0
}

try {
  $logsDir = Join-Path $root '.logs'
  if (-not (Test-Path $logsDir)) {
    New-Item -ItemType Directory -Path $logsDir -Force | Out-Null
  }
  $logFile = Join-Path $logsDir 'server.log'

  # Avoid binding conflict if server is already listening on port 3000 manually
  $alreadyUp = $false
  try {
    $resp = Invoke-WebRequest -Uri 'http://localhost:3000/api/whatsapp/status' -TimeoutSec 2 -UseBasicParsing
    if ($resp.StatusCode -eq 200) { $alreadyUp = $true }
  } catch {}
  if ($alreadyUp) {
    exit 0
  }

  while ($true) {
    try {
      if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 5MB)) {
        Set-Content -Path $logFile -Value "[$(Get-Date -Format 's')] Log rotated." -Encoding UTF8
      }

      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = 'cmd.exe'
      $psi.Arguments = '/c node server.mjs >> .logs\server.log 2>&1'
      $psi.WorkingDirectory = $root
      $psi.UseShellExecute = $false
      $psi.CreateNoWindow = $true
      $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
      $psi.EnvironmentVariables['NODE_ENV'] = 'production'

      $proc = [System.Diagnostics.Process]::Start($psi)
      if ($proc) {
        $proc.WaitForExit()
        $code = $proc.ExitCode
        Add-Content -Path $logFile -Value "[$(Get-Date -Format 's')] server.mjs exited with code $code. Restarting in 5s..." -Encoding UTF8
      }
    } catch {
      Add-Content -Path $logFile -Value "[$(Get-Date -Format 's')] Launcher error: $($_.Exception.Message)" -Encoding UTF8
    }
    Start-Sleep -Seconds 5
  }
} finally {
  if ($mutex) {
    try { $mutex.ReleaseMutex() } catch {}
    $mutex.Dispose()
  }
}
