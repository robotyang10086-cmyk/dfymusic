# Build the Windows backend executables and the Electron installer.
# Requirements (run from the repository root):
#   pip install -r requirements-build.txt
#   npm install (the script runs it in player/ unless -SkipInstall)
# The yt-dlp / ffmpeg / ffprobe executables are build inputs, not checked in.
param(
  [switch]$SkipBackend,
  [switch]$SkipTools,
  [switch]$SkipInstall
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$player = Join-Path $root 'player'
$backendDist = Join-Path $player 'backend-dist'
$pyWork = Join-Path $root 'build-tmp'
New-Item -ItemType Directory -Force -Path $backendDist, $pyWork | Out-Null

function Resolve-Tool([string]$EnvName, [string]$DefaultName) {
  $value = [Environment]::GetEnvironmentVariable($EnvName)
  if ($value -and (Test-Path $value)) { return (Resolve-Path $value).Path }
  $cmd = Get-Command $DefaultName -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

if (-not $SkipBackend) {
  $excludes = @(
    '--exclude-module', 'torch',
    '--exclude-module', 'torchvision',
    '--exclude-module', 'torchaudio',
    '--exclude-module', 'scipy',
    '--exclude-module', 'pandas',
    '--exclude-module', 'matplotlib',
    '--exclude-module', 'sklearn',
    '--exclude-module', 'sympy',
    '--exclude-module', 'tensorflow',
    '--exclude-module', 'tensorboard'
  )
  Push-Location $root
  try {
    & python -m PyInstaller --clean --noconfirm --onefile --name bilimusic-backend `
      --distpath $backendDist --workpath $pyWork --specpath $pyWork @excludes main.py
    if ($LASTEXITCODE -ne 0) { throw 'backend build failed' }
    & python -m PyInstaller --clean --noconfirm --onefile --name hotkey-poll `
      --distpath $backendDist --workpath $pyWork --specpath $pyWork player\scripts\hotkey_poll.py
    if ($LASTEXITCODE -ne 0) { throw 'hotkey helper build failed' }
  } finally {
    Pop-Location
  }
}

if (-not $SkipTools) {
  $tools = @(
    @('AZUSA_YTDLP', 'yt-dlp.exe', 'yt-dlp.exe'),
    @('AZUSA_FFMPEG', 'ffmpeg.exe', 'ffmpeg.exe'),
    @('AZUSA_FFPROBE', 'ffprobe.exe', 'ffprobe.exe')
  )
  foreach ($item in $tools) {
    $source = Resolve-Tool $item[0] $item[1]
    if (-not $source) {
      $missingTool = $item[1]
      $envKey = $item[0]
      throw "Missing ${missingTool}. Install it or set ${envKey} to its full path."
    }
    Copy-Item $source (Join-Path $backendDist $item[2]) -Force
  }
}

if (-not $SkipInstall) {
  Push-Location $player
  try {
    & npm install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
  } finally {
    Pop-Location
  }
}

Push-Location $player
try {
  & npm run dist
  if ($LASTEXITCODE -ne 0) { throw 'electron-builder failed' }
} finally {
  Pop-Location
}

Write-Host 'Build complete. See player\dist.'
