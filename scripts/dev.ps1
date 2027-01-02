# One-command dev setup for Agenstruct on Windows (PowerShell).
# Usage:  scripts/dev.ps1   (from the repository root)
$ErrorActionPreference = "Stop"

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $Root

function Fail($step, $msg) {
    Write-Host "[step:$step] FAILED: $msg" -ForegroundColor Red
    exit 1
}

# 1. Prerequisites
Write-Host "==> checking prerequisites"
if (-not (Get-Command python -ErrorAction SilentlyContinue)) { Fail "prereq" "python not found (need Python 3.10+)" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail "prereq" "node not found (need Node.js 20+)" }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail "prereq" "npm not found" }

# 2. Python core venv + install
Write-Host "==> creating python venv (harnesslab)"
Set-Location (Join-Path $Root "harnesslab")
if (-not (Test-Path .venv)) {
    python -m venv .venv
    if ($LASTEXITCODE -ne 0) { Fail "venv" "python -m venv .venv failed" }
}
& .\.venv\Scripts\python.exe -m pip install -e ".[dev]" fastapi uvicorn httpx
if ($LASTEXITCODE -ne 0) { Fail "pip-install" "pip install failed" }

# 3. Start core in background
Write-Host "==> starting python core (harnesslab serve)"
$core = Start-Process -FilePath ".\.venv\Scripts\harnesslab.exe" -ArgumentList "serve" -PassThru -RedirectStandardOutput "$env:TEMP\agenstruct-core.log" -RedirectStandardError "$env:TEMP\agenstruct-core.err"
Start-Sleep -Seconds 2
if ($core.HasExited) { Fail "core-start" "harnesslab serve exited early; see $env:TEMP\agenstruct-core.log" }

# 4. Studio deps + dev server
Write-Host "==> installing studio dependencies"
Set-Location (Join-Path $Root "agenstruct\apps\studio")
npm install
if ($LASTEXITCODE -ne 0) { Fail "npm-install" "npm install failed" }

Write-Host "==> starting studio dev server"
npm run dev
$studioStatus = $LASTEXITCODE

# 5. Cleanup core on exit
Stop-Process -Id $core.Id -ErrorAction SilentlyContinue
exit $studioStatus
