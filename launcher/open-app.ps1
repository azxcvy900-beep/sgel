$ErrorActionPreference = 'SilentlyContinue'
$launcherDir = $PSScriptRoot
$vbs = Join-Path $launcherDir 'start-hidden.vbs'
$rootDir = Split-Path -Parent $launcherDir
$parentProjectsDir = Split-Path -Parent $rootDir
$negotiatorVbs = Join-Path (Join-Path (Join-Path $parentProjectsDir 'مفاوض-القطع') 'launcher') 'start-negotiator.vbs'

function Test-ServerReady {
  param([string]$Url)
  try {
    $r = Invoke-WebRequest -Uri $Url -TimeoutSec 2 -UseBasicParsing
    return ($r.StatusCode -eq 200)
  } catch {
    return $false
  }
}

if (-not (Test-ServerReady 'http://localhost:3000/api/whatsapp/status')) {
  Start-Process -FilePath 'wscript.exe' -ArgumentList "//B `"$vbs`"" -WindowStyle Hidden
}

if ((Test-Path $negotiatorVbs) -and (-not (Test-ServerReady 'http://localhost:3001/api/whatsapp/status'))) {
  Start-Process -FilePath 'wscript.exe' -ArgumentList "//B `"$negotiatorVbs`"" -WindowStyle Hidden
}

for ($i = 0; $i -lt 30; $i++) {
  if (Test-ServerReady 'http://localhost:3000/api/whatsapp/status') { break }
  Start-Sleep -Milliseconds 500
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
