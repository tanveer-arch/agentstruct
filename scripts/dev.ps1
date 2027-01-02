Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$CoreDir = Join-Path $RootDir "harnesslab"
$StudioDir = Join-Path $RootDir "agenstruct\apps\studio"
$VenvDir = Join-Path $CoreDir ".venv"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
$VenvHarnesslab = Join-Path $VenvDir "Scripts\harnesslab.exe"
$CoreUrl = if ($env:NEXT_PUBLIC_AGENSTRUCT_CORE_URL) { $env:NEXT_PUBLIC_AGENSTRUCT_CORE_URL } else { "http://127.0.0.1:8000" }
$CoreProcess = $null
$CurrentStep = "init"

function Write-Step {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$Message
    )
    $script:CurrentStep = $Name
    Write-Host ""
    Write-Host "==> [$Name] $Message" -ForegroundColor Cyan
}

function Fail-Step {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$Message
    )
    Write-Host ""
    Write-Host "ERROR [step: $Name]: $Message" -ForegroundColor Red
    exit 1
}

try {
    # 1. Check prerequisites
    Write-Step -Name "prerequisites" -Message "Checking Python, Node.js, npm, and repository layout..."

    if (-not (Test-Path -LiteralPath $CoreDir -PathType Container)) {
        Fail-Step -Name "prerequisites" -Message "Missing directory: $CoreDir"
    }
    if (-not (Test-Path -LiteralPath $StudioDir -PathType Container)) {
        Fail-Step -Name "prerequisites" -Message "Missing directory: $StudioDir"
    }

    $PythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $PythonCmd) {
        Fail-Step -Name "prerequisites" -Message "Python 3.10+ is required, but 'python' was not found in PATH."
    }

    & $PythonCmd.Source -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)"
    if ($LASTEXITCODE -ne 0) {
        $PyVer = (& $PythonCmd.Source --version 2>&1) -join " "
        Fail-Step -Name "prerequisites" -Message "Python 3.10+ is required (found $PyVer)."
    }

    $NodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $NodeCmd) {
        Fail-Step -Name "prerequisites" -Message "Node.js 20+ is required, but 'node' was not found in PATH."
    }

    & $NodeCmd.Source -e "const major = Number(process.versions.node.split('.')[0]); process.exit(major >= 20 ? 0 : 1);"
    if ($LASTEXITCODE -ne 0) {
        $NodeVer = (& $NodeCmd.Source --version 2>&1) -join " "
        Fail-Step -Name "prerequisites" -Message "Node.js 20+ is required (found $NodeVer)."
    }

    $NpmCmd = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $NpmCmd) {
        Fail-Step -Name "prerequisites" -Message "npm is required, but 'npm' was not found in PATH."
    }

    $PyVersion = (& $PythonCmd.Source --version 2>&1) -join " "
    $NodeVersion = (& $NodeCmd.Source --version 2>&1) -join " "
    $NpmVersion = (& $NpmCmd.Source --version 2>&1) -join " "
    Write-Host "Using $PyVersion, Node.js $NodeVersion, npm $NpmVersion"

    # 2. Create Python virtual environment
    Write-Step -Name "venv" -Message "Ensuring Python virtual environment exists at harnesslab\.venv..."

    if (-not (Test-Path -LiteralPath $VenvPython -PathType Leaf)) {
        & $PythonCmd.Source -m venv $VenvDir
        if ($LASTEXITCODE -ne 0) {
            Fail-Step -Name "venv" -Message "Failed to create virtual environment at $VenvDir."
        }
    } else {
        Write-Host "Existing virtual environment found at $VenvDir"
    }

    # 3. Install Python core dependencies
    Write-Step -Name "python-install" -Message "Installing Python core dependencies in harnesslab\.venv..."

    Push-Location $CoreDir
    try {
        & $VenvPython -m pip install -e ".[dev]" fastapi uvicorn httpx
        if ($LASTEXITCODE -ne 0) {
            Fail-Step -Name "python-install" -Message "Failed to install Python dependencies in $CoreDir."
        }
    } finally {
        Pop-Location
    }

    if (-not (Test-Path -LiteralPath $VenvHarnesslab -PathType Leaf)) {
        Fail-Step -Name "python-install" -Message "Expected CLI executable not found after install: $VenvHarnesslab"
    }

    # 4. Install Studio dependencies
    Write-Step -Name "studio-install" -Message "Installing Studio npm dependencies..."

    Push-Location $StudioDir
    try {
        & $NpmCmd.Source install
        if ($LASTEXITCODE -ne 0) {
            Fail-Step -Name "studio-install" -Message "Failed to run 'npm install' in $StudioDir."
        }
    } finally {
        Pop-Location
    }

    # 5. Parse core host/port and start Python core
    Write-Step -Name "core-start" -Message "Starting Python core at $CoreUrl..."

    try {
        $ParsedUri = [System.Uri]$CoreUrl
        $CoreHost = $ParsedUri.Host
        $CorePort = $ParsedUri.Port
    } catch {
        Fail-Step -Name "core-start" -Message "Invalid NEXT_PUBLIC_AGENSTRUCT_CORE_URL: $CoreUrl"
    }

    $CoreProcess = Start-Process `
        -FilePath $VenvHarnesslab `
        -ArgumentList @("serve", "--host", $CoreHost, "--port", "$CorePort") `
        -WorkingDirectory $CoreDir `
        -NoNewWindow `
        -PassThru

    $HealthUrl = ($CoreUrl.TrimEnd("/")) + "/api/health"
    $Ready = $false
    for ($i = 0; $i -lt 60; $i++) {
        if ($CoreProcess.HasExited) {
            Fail-Step -Name "core-start" -Message "Python core exited unexpectedly (code $($CoreProcess.ExitCode)) before passing health check at $HealthUrl."
        }
        try {
            $Resp = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 2
            if ($Resp.StatusCode -eq 200) {
                $Ready = $true
                break
            }
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }

    if (-not $Ready) {
        Fail-Step -Name "core-start" -Message "Timed out waiting for Python core health check at $HealthUrl."
    }

    Write-Host "Python core is ready at $CoreUrl" -ForegroundColor Green

    # 6. Start Studio
    Write-Step -Name "studio-start" -Message "Starting Agenstruct Studio at http://localhost:3000 (Ctrl+C stops both services)..."

    $env:NEXT_PUBLIC_AGENSTRUCT_CORE_URL = $CoreUrl
    Push-Location $StudioDir
    try {
        & $NpmCmd.Source run dev
        if ($LASTEXITCODE -ne 0) {
            Fail-Step -Name "studio-start" -Message "Agenstruct Studio exited with code $LASTEXITCODE."
        }
    } finally {
        Pop-Location
    }

    $CurrentStep = "done"
} catch {
    if ($CurrentStep -ne "done") {
        Write-Host ""
        Write-Host "ERROR [step: $CurrentStep]: $($_.Exception.Message)" -ForegroundColor Red
        exit 1
    }
} finally {
    if ($CoreProcess -and -not $CoreProcess.HasExited) {
        Write-Host ""
        Write-Host "==> [cleanup] Stopping Python core (PID $($CoreProcess.Id))..." -ForegroundColor Cyan
        Stop-Process -Id $CoreProcess.Id -Force -ErrorAction SilentlyContinue
    }
}
