[CmdletBinding()]
param(
    [string]$Source = (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)),
    [string]$Output
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$sourceRoot = (Resolve-Path -LiteralPath $Source).Path
if (-not $Output) {
    $Output = Join-Path $sourceRoot 'build\library.json'
}

$knownGames = @{
    'RCDE52' = @{ slug = 'cod3'; title = 'CoD 3'; roles = @('research') }
    'RVYE52' = @{ slug = 'waw'; title = 'CoD: World at War'; roles = @('multiplayer', 'coop') }
    'RJAE52' = @{ slug = 'mwr'; title = 'CoD: Modern Warfare — Reflex'; roles = @('multiplayer') }
    'SC7E52' = @{ slug = 'bo'; title = 'CoD: Black Ops'; roles = @('multiplayer', 'zombies') }
    'SM8E52' = @{ slug = 'mw3'; title = 'CoD: Modern Warfare 3'; roles = @('multiplayer', 'survival') }
}

function Read-EntryPrefix {
    param(
        [System.IO.Compression.ZipArchiveEntry]$Entry,
        [int]$Count = 256
    )

    $buffer = New-Object byte[] $Count
    $stream = $Entry.Open()
    try {
        $offset = 0
        while ($offset -lt $Count) {
            $read = $stream.Read($buffer, $offset, $Count - $offset)
            if ($read -eq 0) { break }
            $offset += $read
        }
        if ($offset -eq $Count) { return $buffer }
        return $buffer[0..([Math]::Max(0, $offset - 1))]
    }
    finally {
        $stream.Dispose()
    }
}

function Read-NullTerminatedAscii {
    param([byte[]]$Bytes, [int]$Offset, [int]$MaximumLength)

    $length = 0
    while ($length -lt $MaximumLength -and ($Offset + $length) -lt $Bytes.Length -and $Bytes[$Offset + $length] -ne 0) {
        $length++
    }
    return [Text.Encoding]::ASCII.GetString($Bytes, $Offset, $length).Trim()
}

$archives = @()
foreach ($file in Get-ChildItem -LiteralPath $sourceRoot -File -Filter '*.zip' | Sort-Object Name) {
    $zip = [IO.Compression.ZipFile]::OpenRead($file.FullName)
    try {
        if ($zip.Entries.Count -ne 1) {
            $archives += [ordered]@{
                fileName = $file.Name
                bytes = $file.Length
                kind = 'unknown'
                status = 'unexpected-entry-count'
                entryCount = $zip.Entries.Count
            }
            continue
        }

        $entry = $zip.Entries[0]
        $prefix = Read-EntryPrefix -Entry $entry
        $extension = [IO.Path]::GetExtension($entry.FullName).ToLowerInvariant()

        if ($extension -eq '.rvz' -and $prefix.Length -ge 184 -and [Text.Encoding]::ASCII.GetString($prefix, 0, 3) -eq 'RVZ') {
            $discId = [Text.Encoding]::ASCII.GetString($prefix, 0x58, 6)
            $headerTitle = Read-NullTerminatedAscii -Bytes $prefix -Offset 0x78 -MaximumLength 64
            $known = $knownGames[$discId]
            $archives += [ordered]@{
                fileName = $file.Name
                entryName = $entry.FullName
                bytes = $file.Length
                payloadBytes = $entry.Length
                kind = 'disc'
                container = 'rvz'
                discId = $discId
                headerTitle = $headerTitle
                slug = if ($known) { $known.slug } else { $null }
                title = if ($known) { $known.title } else { $headerTitle }
                roles = if ($known) { $known.roles } else { @() }
                status = if ($known) { 'verified-header' } else { 'unrecognized-disc' }
            }
            continue
        }

        if ($extension -eq '.wad') {
            $slug = if ($file.Name -like '*Black Ops*') { 'bo' } elseif ($file.Name -like '*Modern Warfare 3*') { 'mw3' } else { $null }
            $archives += [ordered]@{
                fileName = $file.Name
                entryName = $entry.FullName
                bytes = $file.Length
                payloadBytes = $entry.Length
                kind = 'update'
                container = 'wad'
                slug = $slug
                title = if ($slug -eq 'bo') { 'Black Ops update' } elseif ($slug -eq 'mw3') { 'Modern Warfare 3 update' } else { 'Unrecognized Wii update' }
                roles = @('update')
                status = if ($slug) { 'associated-by-package-name' } else { 'unrecognized-update' }
            }
            continue
        }

        $archives += [ordered]@{
            fileName = $file.Name
            entryName = $entry.FullName
            bytes = $file.Length
            payloadBytes = $entry.Length
            kind = 'unknown'
            status = 'unsupported-payload'
        }
    }
    finally {
        $zip.Dispose()
    }
}

$discCount = @($archives | Where-Object { $_.kind -eq 'disc' -and $_.status -eq 'verified-header' }).Count
$updateCount = @($archives | Where-Object { $_.kind -eq 'update' -and $_.status -eq 'associated-by-package-name' }).Count
[long]$payloadBytes = 0
foreach ($archive in $archives) {
    if ($archive.Contains('payloadBytes')) {
        $payloadBytes += [long]$archive.payloadBytes
    }
}

$manifest = [ordered]@{
    schemaVersion = 1
    generatedAt = [DateTime]::UtcNow.ToString('o')
    source = 'local-zip-header-scan'
    summary = [ordered]@{
        discsFound = $discCount
        discsExpected = 5
        updatesFound = $updateCount
        updatesExpected = 2
        payloadBytes = $payloadBytes
        ready = ($discCount -eq 5 -and $updateCount -eq 2)
    }
    archives = $archives
}

$outputDirectory = Split-Path -Parent $Output
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
$json = $manifest | ConvertTo-Json -Depth 8
[IO.File]::WriteAllText($Output, $json, [Text.UTF8Encoding]::new($false))

Write-Host "Scanned $($archives.Count) archives: $discCount/5 discs, $updateCount/2 updates."
Write-Host "Manifest: $Output"
