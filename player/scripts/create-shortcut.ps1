# Create the "大肥鱼播放器" shortcut on the current user's Desktop.
# ASCII-only source (Windows PowerShell 5 reads BOM-less UTF-8 as ANSI);
# the shortcut name is built from Unicode code points.
$ErrorActionPreference = 'Stop'
$playerDir = Split-Path -Parent $PSScriptRoot
$name = -join ([char]0x5927, [char]0x80A5, [char]0x9C7C, [char]0x64AD, [char]0x653E, [char]0x5668)
$desktop = [Environment]::GetFolderPath('Desktop')
$lnkPath = Join-Path $desktop ($name + '.lnk')
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($lnkPath)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$shortcut.Arguments = '"' + (Join-Path $playerDir 'launch.vbs') + '"'
$shortcut.WorkingDirectory = $playerDir
$shortcut.IconLocation = (Join-Path $playerDir 'assets\icon.ico') + ',0'
$shortcut.Description = $name
$shortcut.Save()
Write-Host ("Shortcut created: " + $lnkPath)
