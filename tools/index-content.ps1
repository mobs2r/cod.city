[CmdletBinding()]
param(
    [string]$Source = (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath $Source).Path
$dolphinTool = Join-Path $projectRoot '.runtime\dolphin-2606a\Dolphin-x64\DolphinTool.exe'
if (-not (Test-Path -LiteralPath $dolphinTool)) { throw 'Prepare the local runtime before indexing content.' }

$definitions = @(
    @{ DiscId = 'RCDE52'; Slug = 'cod3'; Image = '.runtime\images\RCDE52.rvz'; Format = 'cod-bundle' },
    @{ DiscId = 'RVYE52'; Slug = 'waw'; Image = '.runtime\images\RVYE52.rvz'; Format = 'fastfile' },
    @{ DiscId = 'RJAE52'; Slug = 'mwr'; Image = 'Call of Duty - Modern Warfare - Reflex (USA) (EnFr)\Call of Duty - Modern Warfare - Reflex (USA) (En,Fr).rvz'; Format = 'fastfile' },
    @{ DiscId = 'SC7E52'; Slug = 'bo'; Image = '.runtime\images\SC7E52.rvz'; Format = 'fastfile-pak' },
    @{ DiscId = 'SM8E52'; Slug = 'mw3'; Image = '.runtime\images\SM8E52.rvz'; Format = 'fastfile-pak' }
)

$sources = @()
$allMultiplayerMaps = @()
$allZombieMaps = @()
$allSurvivalMaps = @()

foreach ($definition in $definitions) {
    $image = Join-Path $projectRoot $definition.Image
    if (-not (Test-Path -LiteralPath $image) -and $definition.DiscId -eq 'RJAE52') {
        $image = Join-Path $projectRoot '.runtime\images\RJAE52.rvz'
    }
    if (-not (Test-Path -LiteralPath $image)) {
        $sources += [ordered]@{ discId = $definition.DiscId; slug = $definition.Slug; ready = $false; format = $definition.Format }
        continue
    }

    $lines = @(& $dolphinTool extract -l -g -i $image)
    if ($LASTEXITCODE -ne 0) { throw "Could not list $($definition.DiscId)." }
    $files = @($lines | Where-Object { $_ -and $_ -notmatch '^///' -and -not $_.EndsWith('/') })
    $fastfiles = @($files | Where-Object { $_ -match '\.ff$' })
    $pakFiles = @($files | Where-Object { $_ -match '\.pak$' })

    $multiplayerMaps = @($fastfiles |
        Where-Object { $_ -match '(^|/)mp_[^/]+\.ff$' -and $_ -notmatch '_(load|loose|temp|characters)\.ff$' } |
        ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_) } |
        Sort-Object -Unique)
    $zombieMaps = @($fastfiles |
        Where-Object { $_ -match '(^|/)zombie_[^/]+\.ff$' -and $_ -notmatch '_(load|loose|temp)\.ff$' } |
        ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_) } |
        Sort-Object -Unique)
    $survivalMaps = @($fastfiles |
        Where-Object { $_ -match '(^|/)so_survival_mp_[^/]+\.ff$' -and $_ -notmatch '_(load|loose|temp)\.ff$' } |
        ForEach-Object { ([IO.Path]::GetFileNameWithoutExtension($_) -replace '^so_survival_', '') } |
        Sort-Object -Unique)
    $campaignModules = @($files |
        Where-Object { $_ -match '^dol_revf/[^/]+\.dol$' } |
        ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_) } |
        Sort-Object -Unique)

    $allMultiplayerMaps += @($multiplayerMaps | ForEach-Object { [ordered]@{ source = $definition.DiscId; name = $_ } })
    $allZombieMaps += @($zombieMaps | ForEach-Object { [ordered]@{ source = $definition.DiscId; name = $_ } })
    $allSurvivalMaps += @($survivalMaps | ForEach-Object { [ordered]@{ source = $definition.DiscId; name = $_ } })

    $sources += [ordered]@{
        discId = $definition.DiscId
        slug = $definition.Slug
        ready = $true
        format = $definition.Format
        fileCount = $files.Count
        fastfileCount = $fastfiles.Count
        pakCount = $pakFiles.Count
        multiplayerMaps = $multiplayerMaps
        zombieMaps = $zombieMaps
        survivalMaps = $survivalMaps
        campaignModules = $campaignModules
    }
}

$index = [ordered]@{
    schemaVersion = 1
    generatedAt = [DateTime]::UtcNow.ToString('o')
    product = 'cod.city'
    design = 'single-host-runtime'
    host = [ordered]@{
        discId = 'SC7E52'
        reason = 'Multiplayer, Zombies, Combat Training AI, mystery box, and wonder-weapon systems coexist in this runtime.'
        extracted = Test-Path -LiteralPath (Join-Path $projectRoot '.runtime\host\SC7E52')
    }
    catalog = [ordered]@{
        multiplayerMapPackages = $allMultiplayerMaps
        zombieMapPackages = $allZombieMaps
        survivalMapPackages = $allSurvivalMaps
        sharedArmory = [ordered]@{
            status = 'binary-schema-research'
            policy = 'all-imported-weapons-available-to-all-modes'
            wonderWeaponsInMultiplayer = $true
            wonderWeaponsInSurvivalTerminals = $true
            wonderWeaponsInMysteryBox = $true
        }
    }
    sources = $sources
}

$unified = [ordered]@{
    schemaVersion = 1
    generatedAt = $index.generatedAt
    product = $index.product
    hostDiscId = 'SC7E52'
    hostExtracted = $index.host.extracted
    runtimeBootVerified = $true
    contentIndexReady = @($sources | Where-Object ready).Count -eq 5
    unifiedBuildReady = $false
    browserRuntimeReady = $false
    stage = 'asset-schema-research'
    mapPackages = [ordered]@{
        multiplayer = $allMultiplayerMaps.Count
        zombies = $allZombieMaps.Count
        survival = $allSurvivalMaps.Count
    }
    playerLimits = [ordered]@{
        multiplayer = 10
        zombies = 8
        survival = 8
        coop = 8
        status = 'target-needs-runtime-validation'
    }
    armory = $index.catalog.sharedArmory
}

$buildRoot = Join-Path $projectRoot 'build'
New-Item -ItemType Directory -Force -Path $buildRoot | Out-Null
[IO.File]::WriteAllText((Join-Path $buildRoot 'content-index.json'), ($index | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText((Join-Path $buildRoot 'unified.json'), ($unified | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))

Write-Host "Indexed $($sources.Count) sources: $($allMultiplayerMaps.Count) multiplayer, $($allZombieMaps.Count) Zombies, and $($allSurvivalMaps.Count) Survival map packages."
Write-Host 'Unified build remains locked until the cross-title asset schemas are implemented.'
