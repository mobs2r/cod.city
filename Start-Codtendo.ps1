[CmdletBinding()]
param(
    [int]$Port = 4173,
    [switch]$NoBrowser,
    [switch]$Verify
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path

& (Join-Path $projectRoot 'tools\scan-library.ps1') -Source $projectRoot
& (Join-Path $projectRoot 'tools\prepare-runtime.ps1') -Source $projectRoot -Verify:$Verify
& (Join-Path $projectRoot 'tools\index-content.ps1') -Source $projectRoot
& (Join-Path $projectRoot 'tools\build-armory-index.ps1') -Source $projectRoot

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js is required to run Codtendo: Wiicomp.' }

& $node.Source (Join-Path $projectRoot 'tools\analyze-t5-zones.mjs') $projectRoot
& $node.Source (Join-Path $projectRoot 'tools\extract-host-weapon-registry.mjs') $projectRoot
& $node.Source (Join-Path $projectRoot 'tools\analyze-host-weapon-structs.mjs') $projectRoot
& $node.Source (Join-Path $projectRoot 'tools\analyze-host-runtime.mjs') $projectRoot
& $node.Source (Join-Path $projectRoot 'tools\build-native-patch-plan.mjs') $projectRoot

if (Test-Path -LiteralPath (Join-Path $projectRoot '.runtime\host\SC7E52\DATA\files\highanim.pak')) {
    & $node.Source (Join-Path $projectRoot 'tools\build-kino-dependencies.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Kino retail dependency manifest could not be rebuilt.' }
}

$sliceModules = @('kino-subset-wasm\kino-subset.wasm', 'nuketown-subset-wasm\multiplayer-subset.wasm', 'underground-subset-wasm\survival-subset.wasm')
$availableModules = @($sliceModules | Where-Object { Test-Path -LiteralPath (Join-Path $projectRoot ".runtime\$_") })
if ($availableModules.Count -eq $sliceModules.Count) {
    & $node.Source (Join-Path $projectRoot 'tools\build-playable-slices.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Slice provenance manifest could not be rebuilt.' }
}

$url = "http://127.0.0.1:$Port/"
if (-not $NoBrowser) { Start-Process $url }

Write-Host "Codtendo: Wiicomp is running at $url"
Write-Host 'Press Ctrl+C to stop.'
& $node.Source (Join-Path $projectRoot 'server.mjs') --port $Port
