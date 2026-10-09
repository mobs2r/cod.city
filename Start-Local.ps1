[CmdletBinding()]
param([int]$Port = 4173)

$ErrorActionPreference = 'Stop'
$localCodeRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Push-Location -LiteralPath $localCodeRoot
try {
    Write-Host "cod.city preview: http://127.0.0.1:$Port/"
    & node (Join-Path $localCodeRoot 'server.mjs') --port $Port
} finally {
    Pop-Location
}
