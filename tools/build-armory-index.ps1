[CmdletBinding()]
param(
    [string]$Source = (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath $Source).Path
$analysisRoot = Join-Path $projectRoot '.runtime\analysis'
$hostFiles = Join-Path $projectRoot '.runtime\host\SC7E52\DATA\files'

$inputs = @(
    @{ DiscId = 'RVYE52'; Mode = 'multiplayer'; Path = '.runtime\analysis\RVYE52\DATA\files\common_mp.ff' },
    @{ DiscId = 'RJAE52'; Mode = 'multiplayer'; Path = '.runtime\analysis\RJAE52\DATA\files\english\common_mp.ff' },
    @{ DiscId = 'SC7E52'; Mode = 'multiplayer'; Path = '.runtime\host\SC7E52\DATA\files\common_mp.ff' },
    @{ DiscId = 'SC7E52'; Mode = 'zombies'; Path = '.runtime\host\SC7E52\DATA\files\common_zombie.ff' },
    @{ DiscId = 'SM8E52'; Mode = 'multiplayer'; Path = '.runtime\analysis\SM8E52\DATA\files\common_mp.ff' },
    @{ DiscId = 'SM8E52'; Mode = 'survival'; Path = '.runtime\analysis\SM8E52\DATA\files\common_survival.ff' }
)

function Find-ZlibOffset([byte[]]$Header) {
    for ($index = 8; $index -lt ($Header.Length - 1); $index++) {
        $cmf = [int]$Header[$index]
        $flag = [int]$Header[$index + 1]
        if (($cmf -band 0x0F) -eq 8 -and ($cmf -shr 4) -le 7 -and ((($cmf * 256) + $flag) % 31) -eq 0) {
            return $index
        }
    }
    return -1
}

function Expand-FastFile([string]$InputPath, [string]$DiscId) {
    $resolved = (Resolve-Path -LiteralPath $InputPath).Path
    $zoneRoot = Join-Path $analysisRoot "$DiscId\zones"
    New-Item -ItemType Directory -Force -Path $zoneRoot | Out-Null
    $zonePath = Join-Path $zoneRoot ((Split-Path $resolved -Leaf) + '.zone')
    if (Test-Path -LiteralPath $zonePath) { return $zonePath }

    $input = [IO.File]::OpenRead($resolved)
    try {
        $header = New-Object byte[] ([Math]::Min(128, $input.Length))
        [void]$input.Read($header, 0, $header.Length)
        $offset = Find-ZlibOffset $header
        if ($offset -lt 0) { throw "No zlib payload found in $resolved." }
        $input.Position = $offset
        $zlib = [IO.Compression.ZLibStream]::new($input, [IO.Compression.CompressionMode]::Decompress, $true)
        try {
            $output = [IO.File]::Create($zonePath)
            try { $zlib.CopyTo($output) } finally { $output.Dispose() }
        }
        finally { $zlib.Dispose() }
    }
    finally { $input.Dispose() }
    return $zonePath
}

$records = @()
$keySources = @{}
$wonderTokens = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)

foreach ($input in $inputs) {
    $path = Join-Path $projectRoot $input.Path
    if (-not (Test-Path -LiteralPath $path)) { continue }
    $zone = Expand-FastFile -InputPath $path -DiscId $input.DiscId
    $text = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($zone))
    $tokens = @([regex]::Matches($text, '[A-Za-z0-9_./#-]{4,}') | ForEach-Object { $_.Value })
    $weaponKeys = @($tokens |
        Where-Object { $_ -cmatch '^(WEAPON|ZOMBIE_WEAPON)_[A-Z0-9_]+$' } |
        Sort-Object -Unique)
    foreach ($key in $weaponKeys) {
        if (-not $keySources.ContainsKey($key)) { $keySources[$key] = [Collections.Generic.HashSet[string]]::new() }
        [void]$keySources[$key].Add($input.DiscId)
    }
    foreach ($token in $tokens | Where-Object { $_ -match '(?i)(ray_gun|thundergun|tesla_gun|teslagun|wunderwaffe|dg2)' }) {
        [void]$wonderTokens.Add($token)
    }
    $records += [ordered]@{
        discId = $input.DiscId
        mode = $input.Mode
        fastfile = Split-Path $path -Leaf
        decompressedBytes = (Get-Item -LiteralPath $zone).Length
        weaponKeyCount = $weaponKeys.Count
        weaponKeys = $weaponKeys
    }
}

$attachmentSuffix = '_(DESC|ACOG|DUAL_ATTACH|DUALCLIP|ELBIT|EXTCLIP|FT|GL|GRIP|IR|MK|REFLEX|SILENCER|UPGRADED|MESSAGE|WEAP_MESSAGE)$'
$canonicalCandidates = @($keySources.Keys |
    Where-Object { $_ -notmatch $attachmentSuffix -and $_ -notmatch '(CANT|CATEGORY|ATTACHMENT|CAMO|RETICLE|CHALLENGE|KILLS|HEADSHOTS)' } |
    Sort-Object |
    ForEach-Object { [ordered]@{ key = $_; sources = @($keySources[$_] | Sort-Object) } })

$wonderWeapons = @()
if (@($wonderTokens | Where-Object { $_ -match '(?i)ray_gun|raygun' }).Count -gt 0) { $wonderWeapons += 'Ray Gun' }
if (@($wonderTokens | Where-Object { $_ -match '(?i)thundergun' }).Count -gt 0) { $wonderWeapons += 'Thunder Gun' }
if (@($wonderTokens | Where-Object { $_ -match '(?i)tesla_gun|teslagun|wunderwaffe|dg2' }).Count -gt 0) { $wonderWeapons += 'Wunderwaffe DG-2' }

$armory = [ordered]@{
    schemaVersion = 1
    generatedAt = [DateTime]::UtcNow.ToString('o')
    product = 'cod.city'
    model = 'one-shared-armory'
    status = 'candidate-index-needs-binary-asset-parser'
    policy = [ordered]@{
        multiplayer = 'all-compatible-weapons'
        mysteryBox = 'all-compatible-weapons'
        survivalTerminals = 'all-compatible-weapons'
        wonderWeaponsInMultiplayer = $true
        wonderWeaponsInSurvival = $true
    }
    wonderWeaponsLocated = $wonderWeapons
    canonicalCandidateCount = $canonicalCandidates.Count
    canonicalCandidates = $canonicalCandidates
    probes = $records
}

$output = Join-Path $projectRoot 'build\shared-armory.json'
[IO.File]::WriteAllText($output, ($armory | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))

$unifiedPath = Join-Path $projectRoot 'build\unified.json'
if (Test-Path -LiteralPath $unifiedPath) {
    $unified = Get-Content -LiteralPath $unifiedPath -Raw | ConvertFrom-Json
    $unified.armory.status = $armory.status
    $unified.armory | Add-Member -NotePropertyName canonicalCandidateCount -NotePropertyValue $canonicalCandidates.Count -Force
    $unified.armory | Add-Member -NotePropertyName wonderWeaponsLocated -NotePropertyValue $wonderWeapons -Force
    [IO.File]::WriteAllText($unifiedPath, ($unified | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))
}

Write-Host "Indexed $($canonicalCandidates.Count) cross-mode weapon candidates."
Write-Host "Wonder weapons located: $($wonderWeapons -join ', ')"
