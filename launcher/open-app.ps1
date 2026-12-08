$ErrorActionPreference = 'SilentlyContinue'
$launcherDir = $PSScriptRoot
$vbs = Join-Path $launcherDir 'start-hidden.vbs'

function Test-ServerReady {
  try {
    $r = Invoke-WebRequest -Uri 'http://localhost:3000/api/whatsapp/status' -TimeoutSec 2 -UseBasicParsing
    return ($r.StatusCode -eq 200)
  } catch {
    return $false
  }
}

if (-not (Test-ServerReady)) {
  Start-Process -FilePath 'wscript.exe' -ArgumentList "//B `"$vbs`"" -WindowStyle Hidden
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-ServerReady) { break }
  }
}

$url = 'http://localhost:3000'
$browsers = @(
  'C:\Program Files\Google\Chrome\Application\chrome.exe',
  'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
  'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Microsoft\Edge\Application\msedge.exe'
)

$launched = $false
foreach ($b in $browsers) {
  if (Test-Path $b) {
    Start-Process -FilePath $b -ArgumentList "--app=$url"
    $launched = $true
    break
  }
}

if (-not $launched) {
  Start-Process $url
}
