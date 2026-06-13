param(
    [string]$Remote = "origin",
    [string]$Branch = "",
    [string]$Message = "",
    [switch]$NoVerify,
    [switch]$NoCommit
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptRoot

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

function Invoke-Capture {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Command,
        [string[]]$Arguments = @()
    )

    $output = & $Command @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) {
        $text = (($output | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine).TrimEnd()
        if ($text) {
            [Console]::Error.WriteLine($text)
        }
        throw "Command failed ($LASTEXITCODE): $Command $([string]::Join(' ', $Arguments))"
    }

    return (($output | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine).Trim()
}

function New-CommitMessage {
    if (-not [string]::IsNullOrWhiteSpace($Message)) {
        return $Message
    }

    return "chore: update qmt quant platform $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
}

Push-Location $projectRoot
try {
    Invoke-Capture -Command "git" -Arguments @("rev-parse", "--is-inside-work-tree") | Out-Null
    Invoke-Capture -Command "git" -Arguments @("remote", "get-url", $Remote) | Out-Null

    if ([string]::IsNullOrWhiteSpace($Branch)) {
        $Branch = Invoke-Capture -Command "git" -Arguments @("branch", "--show-current")
    }

    if ([string]::IsNullOrWhiteSpace($Branch)) {
        throw "Could not determine current branch. Pass -Branch explicitly."
    }

    if (-not $NoVerify) {
        Invoke-External -Command "npm" -Arguments @("run", "verify")
    }

    $status = Invoke-Capture -Command "git" -Arguments @("status", "--porcelain")
    if (-not [string]::IsNullOrWhiteSpace($status)) {
        if ($NoCommit) {
            throw "Working tree has local changes. Remove -NoCommit or commit/stash before pushing."
        }

        Invoke-External -Command "git" -Arguments @("add", "-A")
        $staged = Invoke-Capture -Command "git" -Arguments @("diff", "--cached", "--name-only")
        if (-not [string]::IsNullOrWhiteSpace($staged)) {
            Invoke-External -Command "git" -Arguments @("commit", "-m", (New-CommitMessage))
        }
    }

    $commitSha = Invoke-Capture -Command "git" -Arguments @("rev-parse", "HEAD")
    Invoke-External -Command "git" -Arguments @("push", $Remote, "HEAD:$Branch")

    Write-Output "GitHub push complete."
    Write-Output "Project: $projectRoot"
    Write-Output "Remote: $Remote"
    Write-Output "Branch: $Branch"
    Write-Output "Commit: $commitSha"
}
finally {
    Pop-Location
}
