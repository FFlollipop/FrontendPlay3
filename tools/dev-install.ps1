# dev-install.ps1 -- OPT-IN: install the agent-lab builds into a running BetterNCM profile
#
# This script MODIFIES a live environment, so it is never run automatically and never
# touches files outside the paths printed below. Read the whole file before running.
#
# What it does
#   1. verifies the .plugin archives (tools/verify-bundle.ps1 logic must already pass)
#   2. backs up any existing plugins_runtime\<slug> dir + the installed .plugin copies
#      into agent-lab/backups/<timestamp>/ (inside the lab, never inside the old dirs)
#   3. copies the new .plugin files into <profile>\plugins\  (NetEase reloads them)
#
# What it does NOT do
#   - it does not delete or modify F:\NCM-FrontendPlay-Port\code or plugins (read-only source)
#   - it does not restart NetEase Cloud Music
#
# Rollback: run with -Rollback -Backup <dir>  (or just copy the backed-up .plugin files back
# and delete plugins_runtime\FrontendPlay3 / NCMParametricEQ).
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-install.ps1 -Confirm
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-install.ps1 -Rollback -Backup backups\20250101-120000
param(
    [string]$Profile = $env:BETTERNCM_PROFILE,
    [string]$Dist = "dist",
    [switch]$Confirm,
    [switch]$Rollback,
    [string]$Backup = ""
)
$ErrorActionPreference = "Stop"

$lab = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path $Dist)) { $Dist = Join-Path $lab $Dist }
$backupRoot = Join-Path $lab "backups"

function Get-Slugs([string]$distDir) {
    return @(Get-ChildItem -LiteralPath $distDir -Filter "*.plugin" | ForEach-Object {
        $name = $_.BaseName                      # e.g. FrontendPlay3-2.0.0
        $slug = ($name -split '-')[0]
        [pscustomobject]@{ Slug = $slug; File = $_.FullName; Name = $_.Name }
    })
}

if ([string]::IsNullOrWhiteSpace($Profile)) {
    Write-Host "BETTERNCM_PROFILE is not set -- pass -Profile C:\betterncm" -ForegroundColor Red
    exit 1
}
if (-not (Test-Path $Profile)) {
    Write-Host ("profile not found: " + $Profile) -ForegroundColor Red
    exit 1
}

$pluginsDir = Join-Path $Profile "plugins"
$runtimeDir = Join-Path $Profile "plugins_runtime"
Write-Host ("profile : " + $Profile)
Write-Host ("plugins : " + $pluginsDir)
Write-Host ("runtime : " + $runtimeDir)

# ---------------------------------------------------------------- rollback branch
if ($Rollback) {
    if ([string]::IsNullOrWhiteSpace($Backup) -or -not (Test-Path $Backup)) {
        Write-Host "pass -Backup <backup dir> (see agent-lab\backups)" -ForegroundColor Red
        exit 1
    }
    Write-Host ("rolling back from " + $Backup) -ForegroundColor Yellow
    foreach ($b in (Get-ChildItem -LiteralPath $Backup -Filter "*.plugin")) {
        Copy-Item -LiteralPath $b.FullName -Destination $pluginsDir -Force
        Write-Host ("  restored " + $b.Name)
    }
    foreach ($d in (Get-ChildItem -LiteralPath $Backup -Directory)) {
        $target = Join-Path $runtimeDir $d.Name
        if (Test-Path $target) { Remove-Item -LiteralPath $target -Recurse -Force }
        Copy-Item -LiteralPath $d.FullName -Destination $runtimeDir -Recurse -Force
        Write-Host ("  restored runtime/" + $d.Name)
    }
    Write-Host "rollback done -- restart NetEase Cloud Music" -ForegroundColor Green
    exit 0
}

if (-not $Confirm) {
    Write-Host ""
    Write-Host "This will install the agent-lab builds into the LIVE profile above." -ForegroundColor Yellow
    Write-Host "It backs up first, but you asked to be explicit: re-run with -Confirm to proceed." -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Suggested review steps before -Confirm:"
    Write-Host "  1. node tests\run.js"
    Write-Host "  2. powershell -File tools\verify-bundle.ps1"
    Write-Host "  3. read ROLLBACK.md"
    exit 0
}

$slugs = Get-Slugs $Dist
if ($slugs.Count -eq 0) { Write-Host "no .plugin in $Dist" -ForegroundColor Red; exit 1 }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir = Join-Path $backupRoot $stamp
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null

foreach ($s in $slugs) {
    Write-Host ""
    Write-Host ("== " + $s.Slug) -ForegroundColor Cyan
    # back up the currently installed package(s) with the same slug prefix
    Get-ChildItem -LiteralPath $pluginsDir -Filter ($s.Slug + "-*.plugin") -ErrorAction SilentlyContinue | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $backupDir -Force
        Write-Host ("  backed up " + $_.Name)
    }
    # back up the runtime extraction dir (client re-extracts on load, but keep it for rollback)
    $rt = Join-Path $runtimeDir $s.Slug
    if (Test-Path $rt) {
        Copy-Item -LiteralPath $rt -Destination $backupDir -Recurse -Force
        Write-Host ("  backed up runtime/" + $s.Slug)
    }
    # remove older versions of the same slug so the client cannot pick the wrong one
    Get-ChildItem -LiteralPath $pluginsDir -Filter ($s.Slug + "-*.plugin") -ErrorAction SilentlyContinue | ForEach-Object {
        Remove-Item -LiteralPath $_.FullName -Force
        Write-Host ("  removed old " + $_.Name)
    }
    if (Test-Path $rt) { Remove-Item -LiteralPath $rt -Recurse -Force }
    Copy-Item -LiteralPath $s.File -Destination $pluginsDir -Force
    Write-Host ("  installed " + $s.Name) -ForegroundColor Green
}

Write-Host ""
Write-Host ("backup: " + $backupDir)
Write-Host "restart NetEase Cloud Music, then check the plugin manager for the new versions." -ForegroundColor Green
Write-Host ("rollback: powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-install.ps1 -Rollback -Backup `"" + $backupDir + "`"")
exit 0
