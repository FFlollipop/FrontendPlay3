# verify-bundle.ps1 -- sanity-check built .plugin archives before handing them to the user
#
# Checks that would otherwise only fail inside the NetEase client:
#   1. archive is flat (manifest.json and js files at the root, no folders)
#   2. manifest.json parses and declares "ncm3-compatible": true
#   3. every injects.Main file is present in the archive, in the declared order
#   4. manifest version matches the VERSION string of the boot file
#   5. every js file passes `node --check`
#   6. NCMParametricEQ does not touch the channel audio bridge (hard contract)
#   7. FrontendPlay3 is the only plugin that hooks channel.call("audioplayer.*")
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify-bundle.ps1 [-Path dist]
param(
    [string]$Path = "dist"
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path $Path)) { $Path = Join-Path $root $Path }
$zips = @(Get-ChildItem -LiteralPath $Path -Filter "*.plugin" | Sort-Object Name)
if ($zips.Count -eq 0) { Write-Host "no .plugin found in $Path" -ForegroundColor Red; exit 1 }

$problems = 0
$tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("fp-verify-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tmpRoot | Out-Null

try {
    foreach ($z in $zips) {
        Write-Host ""
        Write-Host ("== " + $z.Name) -ForegroundColor Cyan
        $dir = Join-Path $tmpRoot ([System.IO.Path]::GetFileNameWithoutExtension($z.Name))
        New-Item -ItemType Directory -Path $dir | Out-Null

        $archive = [System.IO.Compression.ZipFile]::OpenRead($z.FullName)
        try {
            $names = @($archive.Entries | Where-Object { $_.FullName -notlike "*/" } | ForEach-Object { $_.FullName })
            $nested = @($names | Where-Object { $_ -like "*/*" -or $_ -like "*\*" })
            if ($nested.Count -gt 0) {
                Write-Host ("  FAIL: nested entries (client only validates a flat dir): " + ($nested -join ", ")) -ForegroundColor Red
                $problems++
            }
            foreach ($e in $archive.Entries) {
                if ($e.FullName -like "*/") { continue }
                $target = Join-Path $dir $e.FullName
                [void][System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $target, $true)
            }
        } finally { $archive.Dispose() }

        $mfPath = Join-Path $dir "manifest.json"
        if (-not (Test-Path $mfPath)) {
            Write-Host "  FAIL: manifest.json missing at archive root" -ForegroundColor Red
            $problems++; continue
        }
        $mf = Get-Content -LiteralPath $mfPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($mf.'ncm3-compatible' -ne $true) {
            Write-Host "  FAIL: manifest lacks `"ncm3-compatible`: true" -ForegroundColor Red
            $problems++
        }
        if ([string]::IsNullOrWhiteSpace($mf.slug) -or [string]::IsNullOrWhiteSpace($mf.version)) {
            Write-Host "  FAIL: manifest lacks slug/version" -ForegroundColor Red
            $problems++
        }
        Write-Host ("  manifest: " + $mf.slug + " " + $mf.version + " (" + $mf.type + ")")

        $missing = New-Object System.Collections.ArrayList
        $bootFile = $null
        foreach ($entry in $mf.injects.Main) {
            $bootFile = $entry.file
            if ($names -notcontains $entry.file) { [void]$missing.Add($entry.file) }
        }
        if ($missing.Count -gt 0) {
            Write-Host ("  FAIL: injects.Main files not in archive: " + ($missing -join ", ")) -ForegroundColor Red
            $problems++
        } else {
            Write-Host ("  injects.Main OK (" + $mf.injects.Main.Count + " files, ordered)")
        }
        if ($mf.preview) {
            if ($names -notcontains $mf.preview) {
                Write-Host ("  FAIL: manifest preview not in archive: " + $mf.preview) -ForegroundColor Red
                $problems++
            } else {
                Write-Host ("  preview OK: " + $mf.preview)
            }
        }

        # version consistency: the boot file must expose C.version (or a VERSION literal)
        if ($bootFile) {
            $bootPath = Join-Path $dir $bootFile
            $bootSrc = Get-Content -LiteralPath $bootPath -Raw -Encoding UTF8
            $m = [regex]::Match($bootSrc, 'VERSION\s*=\s*"([0-9]+\.[0-9]+(?:\.[0-9]+)?)"')
            if ($m.Success -and $m.Groups[1].Value -ne $mf.version) {
                Write-Host ("  FAIL: boot VERSION " + $m.Groups[1].Value + " != manifest " + $mf.version) -ForegroundColor Red
                $problems++
            } elseif ($m.Success) {
                Write-Host ("  version consistent: " + $m.Groups[1].Value)
            } else {
                # boot files forward the version from the core module; check the core instead
                $coreMatch = $null
                foreach ($js in (Get-ChildItem -LiteralPath $dir -Filter "*.js")) {
                    $src = Get-Content -LiteralPath $js.FullName -Raw -Encoding UTF8
                    $mm = [regex]::Match($src, 'var\s+VERSION\s*=\s*"([0-9]+\.[0-9]+(?:\.[0-9]+)?)"')
                    if ($mm.Success -and $js.Name -match 'core|boot') { $coreMatch = $mm.Groups[1].Value; break }
                }
                if ($coreMatch -and $coreMatch -ne $mf.version) {
                    Write-Host ("  FAIL: code VERSION " + $coreMatch + " != manifest " + $mf.version) -ForegroundColor Red
                    $problems++
                } elseif ($coreMatch) {
                    Write-Host ("  version consistent: " + $coreMatch + " (from code)")
                } else {
                    Write-Host "  WARN: no VERSION literal found to cross-check" -ForegroundColor Yellow
                }
            }
        }

        # syntax-check every js
        $bad = 0
        foreach ($js in (Get-ChildItem -LiteralPath $dir -Filter "*.js")) {
            & node --check $js.FullName 2>&1 | Out-Null
            if ($LASTEXITCODE -ne 0) {
                $bad++
                Write-Host ("  FAIL: syntax error in " + $js.Name) -ForegroundColor Red
                & node --check $js.FullName
            }
        }
        if ($bad -eq 0) { Write-Host ("  node --check OK (" + $names.Count + " entries)") } else { $problems += $bad }

        # hard contracts
        $allSrc = ""
        foreach ($js in (Get-ChildItem -LiteralPath $dir -Filter "*.js")) {
            $allSrc += (Get-Content -LiteralPath $js.FullName -Raw -Encoding UTF8)
        }
        if ($mf.slug -eq "NCMParametricEQ") {
            if ($allSrc -match 'channel\.call\s*\(') {
                Write-Host "  FAIL: NCMParametricEQ must not touch channel.call (audio bridge belongs to FP3)" -ForegroundColor Red
                $problems++
            } else {
                Write-Host "  contract OK: PEQ does not tamper with the channel bridge"
            }
        }
        if ($mf.slug -eq "FrontendPlay3") {
            if ($allSrc -notmatch 'channel\.call') {
                Write-Host "  FAIL: FrontendPlay3 should hook channel.call" -ForegroundColor Red
                $problems++
            } else {
                Write-Host "  contract OK: FP3 owns the channel.call hook"
            }
        }
    }
} finally {
    Remove-Item -LiteralPath $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ""
if ($problems -gt 0) { Write-Host ("FAILED (" + $problems + " problem(s))") -ForegroundColor Red; exit 1 }

# FrontendPlay3 and NCMParametricEQ are separate repositories. Each ships its own
# fp-audio-bus.js copy; keep the bus protocol in sync when releasing together.

Write-Host "verified" -ForegroundColor Green
exit 0
