param(
  [string]$OutputDir = "dist"
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $root "manifest.json"
$manifest = Get-Content -Raw -Encoding UTF8 $manifestPath | ConvertFrom-Json
$distPath = Join-Path $root $OutputDir
$packageName = "parallel-bookmarks-$($manifest.version).zip"
$zipPath = Join-Path $distPath $packageName
$stagePath = Join-Path ([System.IO.Path]::GetTempPath()) ("parallel-bookmarks-" + [System.Guid]::NewGuid().ToString("N"))

$packageFiles = @(
  "manifest.json",
  "background.js",
  "bookmarks.html",
  "bookmarks.js",
  "overlay.js",
  "styles.css",
  "_locales/en/messages.json",
  "_locales/zh_CN/messages.json",
  "icons/icon16.png",
  "icons/icon32.png",
  "icons/icon48.png",
  "icons/icon128.png"
)

New-Item -ItemType Directory -Force -Path $distPath | Out-Null
New-Item -ItemType Directory -Force -Path $stagePath | Out-Null

try {
  foreach ($relativePath in $packageFiles) {
    $source = Join-Path $root $relativePath
    if (-not (Test-Path -LiteralPath $source)) {
      throw "Missing package file: $relativePath"
    }

    $destination = Join-Path $stagePath $relativePath
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination -Force
  }

  if (Test-Path -LiteralPath $zipPath) {
    Remove-Item -LiteralPath $zipPath -Force
  }

  Compress-Archive -Path (Join-Path $stagePath "*") -DestinationPath $zipPath -Force
  Write-Output $zipPath
}
finally {
  if (Test-Path -LiteralPath $stagePath) {
    Remove-Item -LiteralPath $stagePath -Recurse -Force
  }
}
