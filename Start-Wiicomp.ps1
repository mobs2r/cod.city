[CmdletBinding()]
param(
    [int]$Port = 4173,
    [switch]$NoBrowser
)

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Warning 'Start-Wiicomp.ps1 is retained as an alias. Use Start-Codtendo.ps1.'
& (Join-Path $projectRoot 'Start-Codtendo.ps1') -Port $Port -NoBrowser:$NoBrowser
