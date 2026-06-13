param(
    [string]$Remote = "origin",
    [string]$Branch = "",
    [string]$Message = "",
    [Parameter(Mandatory = $true)]
    [string]$HostName,
    [string]$User = "root",
    [int]$Port = 22,
    [string]$IdentityFile = "",
    [string]$RemoteRoot = "/opt/qmt-quant-platform",
    [int]$AppPort = 6173,
    [string]$ServiceName = "qmt-quant-platform",
    [string]$MarketDataProvider = "auto",
    [switch]$SkipTests
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$pushScript = Join-Path $scriptRoot "push-github.ps1"
$deployScript = Join-Path $scriptRoot "deploy-aliyun.ps1"

if (-not (Test-Path -LiteralPath $pushScript)) {
    throw "Push script not found: $pushScript"
}
if (-not (Test-Path -LiteralPath $deployScript)) {
    throw "Deploy script not found: $deployScript"
}

$pushArgs = @("-ExecutionPolicy", "Bypass", "-File", $pushScript, "-Remote", $Remote)
if ($SkipTests) {
    $pushArgs += "-NoVerify"
}
if (-not [string]::IsNullOrWhiteSpace($Branch)) {
    $pushArgs += @("-Branch", $Branch)
}
if (-not [string]::IsNullOrWhiteSpace($Message)) {
    $pushArgs += @("-Message", $Message)
}

$deployArgs = @(
    "-ExecutionPolicy", "Bypass",
    "-File", $deployScript,
    "-HostName", $HostName,
    "-User", $User,
    "-Port", "$Port",
    "-RemoteRoot", $RemoteRoot,
    "-AppPort", "$AppPort",
    "-ServiceName", $ServiceName,
    "-MarketDataProvider", $MarketDataProvider
)
if (-not [string]::IsNullOrWhiteSpace($IdentityFile)) {
    $deployArgs += @("-IdentityFile", $IdentityFile)
}
if ($SkipTests) {
    $deployArgs += "-SkipTests"
}

& powershell @pushArgs
if ($LASTEXITCODE -ne 0) {
    throw "GitHub push failed."
}

& powershell @deployArgs
if ($LASTEXITCODE -ne 0) {
    throw "Aliyun deployment failed."
}
