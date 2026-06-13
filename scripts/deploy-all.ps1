param(
    [string]$Remote = "origin",
    [string]$Branch = "",
    [string]$Message = "",
    [switch]$SkipTests,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$DeployArgs
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $scriptRoot
$pushScript = Join-Path $scriptRoot "push-github.ps1"
$deployScript = Join-Path $scriptRoot "deploy-aliyun.py"

function Invoke-External {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Command,
        [string[]]$Arguments = @()
    )

    & $Command @Arguments
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        throw "Command failed ($exitCode): $Command $([string]::Join(' ', $Arguments))"
    }
}

if (-not (Test-Path -LiteralPath $pushScript)) {
    throw "Push script not found: $pushScript"
}

if (-not (Test-Path -LiteralPath $deployScript)) {
    throw "Deploy script not found: $deployScript"
}

Push-Location $repoRoot
try {
    if (-not $SkipTests) {
        Invoke-External -Command "npm" -Arguments @("test")
    }

    $pushArguments = @("-ExecutionPolicy", "Bypass", "-File", $pushScript, "-Remote", $Remote, "-NoVerify")
    if (-not [string]::IsNullOrWhiteSpace($Branch)) {
        $pushArguments += @("-Branch", $Branch)
    }
    if (-not [string]::IsNullOrWhiteSpace($Message)) {
        $pushArguments += @("-Message", $Message)
    }

    $deployArguments = @($deployScript, "--skip-tests") + $DeployArgs

    Invoke-External -Command "powershell" -Arguments $pushArguments
    Invoke-External -Command "python" -Arguments $deployArguments
}
finally {
    Pop-Location
}
