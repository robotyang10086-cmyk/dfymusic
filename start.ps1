# Legacy entry kept as an alias: the desktop lyric window now lives inside
# the player, so this launches the player itself.
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'player\start.ps1')
