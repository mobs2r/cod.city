[CmdletBinding()]
param(
    [string]$Source = (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)),
    [switch]$Verify
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$projectRoot = (Resolve-Path -LiteralPath $Source).Path
$runtimeRoot = Join-Path $projectRoot '.runtime'
$imagesRoot = Join-Path $runtimeRoot 'images'
$dolphinArchive = Join-Path $runtimeRoot 'dolphin-2606a-x64.7z'
$dolphinDirectory = Join-Path $runtimeRoot 'dolphin-2606a'
$dolphinTool = Join-Path $dolphinDirectory 'Dolphin-x64\DolphinTool.exe'
$dolphinExecutable = Join-Path $dolphinDirectory 'Dolphin-x64\Dolphin.exe'
$downloadUrl = 'https://dl.dolphin-emu.org/releases/2606a/dolphin-2606a-x64.7z'

New-Item -ItemType Directory -Force -Path $runtimeRoot, $imagesRoot | Out-Null

if (-not (Test-Path -LiteralPath $dolphinArchive)) {
    Write-Host 'Downloading the official Dolphin 2606a portable runtime...'
    & curl.exe -L --fail --output $dolphinArchive $downloadUrl
    if ($LASTEXITCODE -ne 0) { throw 'Dolphin download failed.' }
}

if (-not (Test-Path -LiteralPath $dolphinTool)) {
    Write-Host 'Extracting the Dolphin runtime...'
    New-Item -ItemType Directory -Force -Path $dolphinDirectory | Out-Null
    & tar.exe -xf $dolphinArchive -C $dolphinDirectory
    if ($LASTEXITCODE -ne 0) { throw 'Dolphin extraction failed.' }
}

$images = @{
    'RCDE52' = @{ Zip = 'Call of Duty 3 (USA).zip'; Output = '.runtime\images\RCDE52.rvz' }
    'RVYE52' = @{ Zip = 'Call of Duty - World at War (USA).zip'; Output = '.runtime\images\RVYE52.rvz' }
    'RJAE52' = @{ Zip = 'Call of Duty - Modern Warfare - Reflex (USA) (EnFr).zip'; Output = '.runtime\images\RJAE52.rvz' }
    'SC7E52' = @{ Zip = 'Call of Duty - Black Ops (USA).zip'; Output = '.runtime\images\SC7E52.rvz' }
    'SM8E52' = @{ Zip = 'Call of Duty - Modern Warfare 3 (USA).zip'; Output = '.runtime\images\SM8E52.rvz' }
}

foreach ($discId in $images.Keys) {
    $item = $images[$discId]
    $destination = Join-Path $projectRoot $item.Output
    if (Test-Path -LiteralPath $destination) { continue }
    $archivePath = Join-Path $projectRoot $item.Zip
    if (-not (Test-Path -LiteralPath $archivePath)) { continue }
    Write-Host "Preparing compatibility image $discId..."
    $zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
    try {
        $entry = @($zip.Entries | Where-Object { $_.FullName.EndsWith('.rvz', [StringComparison]::OrdinalIgnoreCase) })[0]
        if (-not $entry) { throw "No RVZ payload found in $($item.Zip)." }
        $input = $entry.Open()
        try {
            $output = [IO.File]::Create($destination)
            try { $input.CopyTo($output, 1MB) } finally { $output.Dispose() }
        }
        finally { $input.Dispose() }
    }
    finally { $zip.Dispose() }
}

function Get-RelativeProjectPath([string]$Path) {
    return [IO.Path]::GetRelativePath($projectRoot, $Path).Replace('\', '/')
}

function Get-ImageState([string]$DiscId) {
    $item = $images[$DiscId]
    $path = Join-Path $projectRoot $item.Output
    if (-not (Test-Path -LiteralPath $path)) {
        return [ordered]@{ ready = $false; verified = $false; discId = $DiscId; image = (Get-RelativeProjectPath $path) }
    }
    $headerText = (& $dolphinTool header -j -i $path) -join "`n"
    $header = $headerText | ConvertFrom-Json
    if ($header.game_id -ne $DiscId) { throw "Expected $DiscId but found $($header.game_id) in $path." }
    $verified = $false
    if ($Verify) {
        $verification = (& $dolphinTool verify -i $path) -join "`n"
        if ($LASTEXITCODE -ne 0 -or $verification -notmatch 'Problems Found:\s+No') { throw "Verification failed for $DiscId.`n$verification" }
        $verified = $true
    }
    return [ordered]@{ ready = $true; verified = $verified; discId = $DiscId; image = (Get-RelativeProjectPath $path) }
}

$imageStates = [ordered]@{}
foreach ($discId in @('RCDE52', 'RVYE52', 'RJAE52', 'SC7E52', 'SM8E52')) {
    $imageStates[$discId] = Get-ImageState $discId
}
$runtime = [ordered]@{
    schemaVersion = 1
    generatedAt = [DateTime]::UtcNow.ToString('o')
    adapter = 'Dolphin 2606a'
    executable = Get-RelativeProjectPath $dolphinExecutable
    sourceImagesReady = $false
    browserReady = $false
    researchOnly = $true
    package = [ordered]@{
        source = $downloadUrl
        sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $dolphinArchive).Hash
    }
    hostDiscId = 'SC7E52'
    images = $imageStates
}
$runtime.sourceImagesReady = @($runtime.images.Values | Where-Object { -not $_.ready }).Count -eq 0

$output = Join-Path $projectRoot 'build\runtime.json'
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $output) | Out-Null
[IO.File]::WriteAllText($output, ($runtime | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
Write-Host "Source images ready: $($runtime.sourceImagesReady)"
Write-Host "Runtime manifest: $output"
