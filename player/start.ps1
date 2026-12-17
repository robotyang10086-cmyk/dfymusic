# Launch the Electron player. The Python lyric backend is started automatically
# by the player if port 8765 has no service.
# (ASCII only: Windows PowerShell 5 reads BOM-less UTF-8 as ANSI and can break parsing.)
$ErrorActionPreference = 'Stop'
$playerDir = $PSScriptRoot
$electron = Join-Path $playerDir 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electron)) {
    Write-Host 'Electron not found. Run "npm install" in the player folder first.'
    Write-Host 'If the download is slow, set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ before npm install.'
    exit 1
}
# Some terminal environments set ELECTRON_RUN_AS_NODE; Electron would then run as Node and fail.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
Start-Process -FilePath $electron -ArgumentList $playerDir -WorkingDirectory $playerDir
