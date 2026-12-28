param(
  [Parameter(Mandatory = $true)]
  [string]$ExtensionDir,
  [switch]$VerifyOnly,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$srcDir = Join-Path $repoRoot 'overlay\extension-isolated-io'
$files = @(
  'isolated-io.mjs',
  'isolated-dom.mjs',
  'isolated-audio.mjs',
  'isolated-stream.mjs'
)

function Get-Sha256Lower([string]$FilePath) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $stream = [System.IO.File]::OpenRead($FilePath)
    try {
      $bytes = $sha.ComputeHash($stream)
      return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
    } finally {
      $stream.Dispose()
    }
  } finally {
    $sha.Dispose()
  }
}

if (-not (Test-Path -LiteralPath $srcDir)) {
  throw "Source overlay directory not found: $srcDir"
}

if (-not (Test-Path -LiteralPath $ExtensionDir)) {
  if ($VerifyOnly -or $DryRun) {
    throw "Target extension directory not found: $ExtensionDir"
  }
  New-Item -ItemType Directory -Force -Path $ExtensionDir | Out-Null
}

$entries = @()
foreach ($f in $files) {
  $srcPath = Join-Path $srcDir $f
  $dstPath = Join-Path $ExtensionDir $f
  if (-not (Test-Path -LiteralPath $srcPath)) {
    throw "Missing source module: $srcPath"
  }
  $srcHash = Get-Sha256Lower $srcPath
  $srcBytes = (Get-Item -LiteralPath $srcPath).Length

  if ($VerifyOnly) {
    if (-not (Test-Path -LiteralPath $dstPath)) {
      throw "Verification failed — missing file: $dstPath"
    }
    $dstHash = Get-Sha256Lower $dstPath
    if ($dstHash -ne $srcHash) {
      throw "Verification failed — SHA-256 mismatch for $f (expected=$srcHash actual=$dstHash)"
    }
    Write-Output "OK: $f (sha256=$dstHash)"
  } elseif ($DryRun) {
    Write-Output "DRY-RUN: would copy $srcPath -> $dstPath (bytes=$srcBytes, sha256=$srcHash)"
  } else {
    Copy-Item -LiteralPath $srcPath -Destination $dstPath -Force
    $dstHash = Get-Sha256Lower $dstPath
    if ($dstHash -ne $srcHash) {
      throw "Copy verification failed — SHA-256 mismatch for $f (expected=$srcHash actual=$dstHash)"
    }
    Write-Output "INSTALLED: $f -> $dstPath (bytes=$srcBytes, sha256=$dstHash)"
  }

  $entries += [ordered]@{
    name   = $f
    bytes  = $srcBytes
    sha256 = $srcHash
  }
}

if (-not $VerifyOnly -and -not $DryRun) {
  $manifestPath = Join-Path $ExtensionDir 'isolated-io-manifest.json'
  $manifest = [ordered]@{
    component = 'vibe-extension-isolated-io'
    updatedAt = (Get-Date).ToUniversalTime().ToString('o')
    note      = 'Does not overwrite upstream background.js; wire imports in your unpacked extension build.'
    files     = $entries
  }
  [IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
  Write-Output "WROTE MANIFEST: $manifestPath"
}
