# package-plugins.ps1 -- build the FrontendPlay3 BetterNCM .plugin package
#
# .plugin is a plain zip whose entries sit at the archive root (manifest.json + js files).
# Verified against the 0.1.x packages in code/ (flat layout, no sub-directories).
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\package-plugins.ps1
#   ... -OutDir dist -Force       # overwrite existing archives
#
# Exit code 0 = ok, 1 = validation failed.
param(
    [string]$OutDir = "dist",
    [switch]$Force
)
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path $OutDir)) { $OutDir = Join-Path $root $OutDir }
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }

function Get-ManifestVersion([string]$dir) {
    $mf = Join-Path $dir "manifest.json"
    if (-not (Test-Path $mf)) { throw "missing manifest.json in $dir" }
    $j = Get-Content -LiteralPath $mf -Raw -Encoding UTF8 | ConvertFrom-Json
    return $j
}

$targets = @(
    @{ Name = "FrontendPlay3"; Dir = $root }
)

$failed = 0
foreach ($t in $targets) {
    Write-Host ""
    Write-Host ("== " + $t.Name) -ForegroundColor Cyan
    try {
        $j = Get-ManifestVersion $t.Dir
    } catch {
        Write-Host ("  FAIL: " + $_.Exception.Message) -ForegroundColor Red
        $failed++; continue
    }

    if ($j.'ncm3-compatible' -ne $true) {
        Write-Host "  FAIL: manifest must declare `"ncm3-compatible`: true" -ForegroundColor Red
        $failed++; continue
    }

    # injects.Main is an ordered file list -- every entry must exist, order is kept
    $files = New-Object System.Collections.ArrayList
    foreach ($entry in $j.injects.Main) {
        $f = $entry.file
        $p = Join-Path $t.Dir $f
        if (-not (Test-Path $p)) {
            Write-Host ("  FAIL: injects.Main references missing file: " + $f) -ForegroundColor Red
            $failed++
        } else {
            [void]$files.Add($p)
        }
    }
    if ($failed -gt 0) { continue }

    # optional preview image declared in manifest (included in the flat archive too)
    $previewPath = $null
    if ($j.preview) {
        $previewPath = Join-Path $t.Dir $j.preview
        if (-not (Test-Path $previewPath)) {
            Write-Host ("  FAIL: manifest preview file missing: " + $j.preview) -ForegroundColor Red
            $failed++; continue
        }
    }

    # node --check every js file (better to catch a syntax error here than in the client)
    $nodeOk = $true
    foreach ($p in $files) {
        if (-not $p.EndsWith(".js")) { continue }
        & node --check $p 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Host ("  FAIL: syntax error in " + (Split-Path -Leaf $p)) -ForegroundColor Red
            & node --check $p
            $nodeOk = $false
            $failed++
        }
    }
    if (-not $nodeOk) { continue }

    $zipName = $t.Name + "-" + $j.version + ".plugin"
    $zipPath = Join-Path $OutDir $zipName
    if ((Test-Path $zipPath) -and (-not $Force)) {
        Write-Host ("  SKIP: " + $zipName + " exists (use -Force to overwrite)") -ForegroundColor Yellow
        continue
    }
    if (Test-Path $zipPath) { Remove-Item -LiteralPath $zipPath -Force }

    # manifest first, then the js files in injects order
    $all = New-Object System.Collections.ArrayList
    [void]$all.Add((Join-Path $t.Dir "manifest.json"))
    if ($previewPath) { [void]$all.Add($previewPath) }
    foreach ($p in $files) { [void]$all.Add($p) }

    # Compress-Archive refuses non-.zip destinations: build a temp .zip, then rename
    $tmpZip = Join-Path $OutDir ("_tmp_" + $t.Name + ".zip")
    if (Test-Path $tmpZip) { Remove-Item -LiteralPath $tmpZip -Force }
    Compress-Archive -Path $all.ToArray() -DestinationPath $tmpZip -CompressionLevel Optimal
    Move-Item -LiteralPath $tmpZip -Destination $zipPath -Force
    $hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
    $len = (Get-Item -LiteralPath $zipPath).Length
    Write-Host ("  OK  " + $zipName + "  " + $files.Count + " js + manifest" + $(if ($previewPath) { " + preview" } else { "" }) + ", " + [math]::Round($len / 1024, 1) + " KB") -ForegroundColor Green
    Write-Host ("      sha256 " + $hash)
    Write-Host ("      files: " + (($files | ForEach-Object { Split-Path -Leaf $_ }) -join ", "))
}

Write-Host ""
if ($failed -gt 0) {
    Write-Host ("FAILED (" + $failed + " problem(s))") -ForegroundColor Red
    exit 1
}
Write-Host "all packages built" -ForegroundColor Green
exit 0
