$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$cargoToml = Get-Content (Join-Path $repoRoot 'Cargo.toml') -Raw
if ($cargoToml -notmatch '(?m)^version\s*=\s*"([^"]+)"') {
    throw 'Failed to read version from Cargo.toml'
}
$version = $Matches[1]

Write-Host "Building Ptyloom v$version Windows MSI..."

Push-Location $repoRoot
try {
    node scripts/generate-icons.mjs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    $tauriCli = Join-Path $repoRoot 'frontend\node_modules\@tauri-apps\cli\tauri.js'
    if (-not (Test-Path $tauriCli)) {
        npm.cmd --prefix frontend install
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    $msiDir = Join-Path $repoRoot 'target\release\bundle\msi'
    if (Test-Path $msiDir) {
        Get-ChildItem -Path $msiDir -Filter '*.msi' | Remove-Item -Force -ErrorAction SilentlyContinue
    }

    npm.cmd --prefix frontend run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Push-Location (Join-Path $repoRoot 'apps\desktop')
    try {
        node $tauriCli build --bundles msi
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
    }

    $builtMsi = Get-ChildItem -Path $msiDir -Filter "Ptyloom_${version}_*.msi" |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1

    if (-not $builtMsi) {
        $builtMsi = Get-ChildItem -Path $msiDir -Filter '*.msi' |
            Where-Object { $_.Name -notlike 'ptyloom-v*' } |
            Sort-Object LastWriteTime -Descending |
            Select-Object -First 1
    }

    if (-not $builtMsi) {
        throw "No .msi file found in $msiDir"
    }

    $archTag = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x86_64' }
    $namedPath = Join-Path $msiDir "ptyloom-v$version-windows-$archTag.msi"
    if ($builtMsi.FullName -ne $namedPath) {
        Copy-Item -LiteralPath $builtMsi.FullName -Destination $namedPath -Force
    }

    $summaryScript = Join-Path $repoRoot 'scripts\windows-msi\set-msi-summary.ps1'
    & $summaryScript -MsiPath $namedPath

    $info = Get-Item -LiteralPath $namedPath
    Write-Host ("Generated MSI: {0} ({1:N2} MB)" -f $info.FullName, ($info.Length / 1MB))
} finally {
    Pop-Location
}
