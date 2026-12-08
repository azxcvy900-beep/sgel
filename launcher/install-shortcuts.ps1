$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$wsh = New-Object -ComObject WScript.Shell

$desktop = [Environment]::GetFolderPath('Desktop')
$startup = [Environment]::GetFolderPath('Startup')
$iconPath = Join-Path $root 'public\app-icon.ico'

# "رقيب الصيانة الذكي"
$desktopName = ([char[]]@(0x0631,0x0642,0x064A,0x0628,0x0020,0x0627,0x0644,0x0635,0x064A,0x0627,0x0646,0x0629,0x0020,0x0627,0x0644,0x0630,0x0643,0x064A) -join '') + '.lnk'
$desktopLnk = Join-Path $desktop $desktopName

$s1 = $wsh.CreateShortcut($desktopLnk)
$s1.TargetPath = "$env:SystemRoot\System32\wscript.exe"
$s1.Arguments = '//B "' + (Join-Path $root 'launcher\open-app.vbs') + '"'
$s1.WorkingDirectory = $root
$s1.IconLocation = "$iconPath, 0"
$s1.Description = 'Raqeeb Smart WhatsApp Maintenance Auto-Reply App'
$s1.Save()

$startupLnk = Join-Path $startup 'RaqeebWhatsAppBot.lnk'
$s2 = $wsh.CreateShortcut($startupLnk)
$s2.TargetPath = "$env:SystemRoot\System32\wscript.exe"
$s2.Arguments = '//B "' + (Join-Path $root 'launcher\start-hidden.vbs') + '"'
$s2.WorkingDirectory = $root
$s2.IconLocation = "$iconPath, 0"
$s2.Description = 'Auto-start Raqeeb WhatsApp Auto-Reply Bot silently'
$s2.Save()

Write-Output "DESKTOP_SHORTCUT=$desktopLnk"
Write-Output "STARTUP_SHORTCUT=$startupLnk"
