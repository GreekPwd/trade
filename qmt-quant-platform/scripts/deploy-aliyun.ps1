param(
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
$projectRoot = Split-Path -Parent $scriptRoot
$tempDir = Join-Path $projectRoot "temp"
$archivePath = Join-Path $tempDir "qmt-quant-platform-deploy.zip"

function Invoke-External {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Command,
        [string[]]$Arguments = @()
    )

    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Command failed ($LASTEXITCODE): $Command $([string]::Join(' ', $Arguments))"
    }
}

function New-Archive {
    if (-not (Test-Path -LiteralPath $tempDir)) {
        New-Item -ItemType Directory -Path $tempDir | Out-Null
    }
    if (Test-Path -LiteralPath $archivePath) {
        Remove-Item -LiteralPath $archivePath
    }

    $exclude = @(
        ".git",
        "node_modules",
        "temp",
        ".env",
        ".env.*",
        "qmt.config.json"
    )

    $items = Get-ChildItem -LiteralPath $projectRoot -Force | Where-Object {
        $name = $_.Name
        -not ($exclude | Where-Object { $name -like $_ })
    }

    Compress-Archive -Path $items.FullName -DestinationPath $archivePath -Force
    if (Test-Path -LiteralPath $archivePath) {
        return $archivePath
    }

    throw "Archive was not created: $archivePath"
}

function Get-SshArgs {
    $args = @("-p", "$Port", "-o", "StrictHostKeyChecking=accept-new")
    if (-not [string]::IsNullOrWhiteSpace($IdentityFile)) {
        $args += @("-i", $IdentityFile)
    }
    return $args
}

function Get-ScpArgs {
    $args = @("-P", "$Port", "-o", "StrictHostKeyChecking=accept-new")
    if (-not [string]::IsNullOrWhiteSpace($IdentityFile)) {
        $args += @("-i", $IdentityFile)
    }
    return $args
}

Push-Location $projectRoot
try {
    if (-not $SkipTests) {
        Invoke-External -Command "npm" -Arguments @("run", "verify")
    }

    $archive = New-Archive
    $release = Get-Date -Format "yyyyMMddHHmmss"
    $remoteArchive = "/tmp/qmt-quant-platform-$release.zip"
    $target = "$User@$HostName"
    $releaseDir = "$RemoteRoot/releases/$release"
    $currentDir = "$RemoteRoot/current"
    $serviceFile = "/etc/systemd/system/$ServiceName.service"

    Invoke-External -Command "scp" -Arguments ((Get-ScpArgs) + @("$archive", "$target`:$remoteArchive"))

    $remoteScript = @"
set -e
mkdir -p "$RemoteRoot/releases"
rm -rf "$releaseDir"
mkdir -p "$releaseDir"
unzip -oq "$remoteArchive" -d "$releaseDir"
cd "$releaseDir"
if [ -f package-lock.json ]; then npm ci --omit=dev; fi
ln -sfn "$releaseDir" "$currentDir"
cat > "$serviceFile" <<'EOF'
[Unit]
Description=Personal QMT Quant Platform
After=network.target

[Service]
Type=simple
WorkingDirectory=$currentDir
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=$AppPort
Environment=MARKET_DATA_PROVIDER=$MarketDataProvider
ExecStart=/usr/bin/env node server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable "$ServiceName"
systemctl restart "$ServiceName"
sleep 2
curl -fsS "http://127.0.0.1:$AppPort/api/health"
rm -f "$remoteArchive"
"@

    Invoke-External -Command "ssh" -Arguments ((Get-SshArgs) + @($target, $remoteScript))

    Write-Output "Aliyun deployment complete."
    Write-Output "Service: $ServiceName"
    Write-Output "Remote root: $RemoteRoot"
    Write-Output "Health: http://$HostName`:$AppPort/api/health"
}
finally {
    Pop-Location
}
