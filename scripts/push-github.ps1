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
$repoRoot = Split-Path -Parent $scriptRoot
$fallbackScript = Join-Path $scriptRoot "push-github-fallback.py"

function Format-Command {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Command,
        [string[]]$Arguments = @()
    )

    if (-not $Arguments -or $Arguments.Count -eq 0) {
        return $Command
    }

    return "$Command $([string]::Join(' ', $Arguments))"
}

function Invoke-External {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Command,
        [string[]]$Arguments = @()
    )

    & $Command @Arguments
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        throw "Command failed ($exitCode): $(Format-Command -Command $Command -Arguments $Arguments)"
    }
}

function Invoke-ExternalCapture {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Command,
        [string[]]$Arguments = @()
    )

    $output = & $Command @Arguments 2>&1
    $exitCode = $LASTEXITCODE
    $text = (($output | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine).TrimEnd()

    if ($exitCode -ne 0) {
        if ($text) {
            [Console]::Error.WriteLine($text)
        }
        throw "Command failed ($exitCode): $(Format-Command -Command $Command -Arguments $Arguments)"
    }

    return $text
}

function Invoke-GitRemote {
    param(
        [string[]]$Arguments = @()
    )

    Invoke-External -Command "git" -Arguments (@("-c", "http.https://github.com.proxy=") + $Arguments)
}

function New-CommitMessage {
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"

    if (-not [string]::IsNullOrWhiteSpace($Message)) {
        return $Message
    }

    return "chore: deploy trade site $timestamp"
}

function Publish-Branch {
    param(
        [Parameter(Mandatory = $true)]
        [string]$TargetRemote,
        [Parameter(Mandatory = $true)]
        [string]$TargetBranch
    )

    try {
        Invoke-GitRemote -Arguments @("push", $TargetRemote, "HEAD:$TargetBranch")
    }
    catch {
        if (-not (Test-Path -LiteralPath $fallbackScript)) {
            throw
        }

        Write-Warning "git push failed; trying GitHub REST fallback for branch '$TargetBranch'."
        Invoke-External -Command "python" -Arguments @($fallbackScript, "--branch", $TargetBranch)
    }
}

Push-Location $repoRoot
try {
    $null = Invoke-ExternalCapture -Command "git" -Arguments @("rev-parse", "--is-inside-work-tree")
    $null = Invoke-ExternalCapture -Command "git" -Arguments @("remote", "get-url", $Remote)

    if ([string]::IsNullOrWhiteSpace($Branch)) {
        $Branch = Invoke-ExternalCapture -Command "git" -Arguments @("branch", "--show-current")
    }

    if ([string]::IsNullOrWhiteSpace($Branch)) {
        throw "Could not determine the current branch. Pass -Branch explicitly."
    }

    if (-not $NoVerify) {
        Invoke-External -Command "npm" -Arguments @("test")
    }

    $status = Invoke-ExternalCapture -Command "git" -Arguments @("status", "--porcelain")
    if (-not [string]::IsNullOrWhiteSpace($status)) {
        if ($NoCommit) {
            throw "Working tree has local changes. Remove -NoCommit or commit/stash changes before pushing."
        }

        Invoke-External -Command "git" -Arguments @("add", "-A")
        $staged = Invoke-ExternalCapture -Command "git" -Arguments @("diff", "--cached", "--name-only")
        if (-not [string]::IsNullOrWhiteSpace($staged)) {
            Invoke-External -Command "git" -Arguments @("commit", "-m", (New-CommitMessage))
        }
    }

    $commitSha = Invoke-ExternalCapture -Command "git" -Arguments @("rev-parse", "HEAD")
    Publish-Branch -TargetRemote $Remote -TargetBranch $Branch

    Write-Output "GitHub push complete."
    Write-Output "Remote: $Remote"
    Write-Output "Branch: $Branch"
    Write-Output "Commit: $commitSha"
}
finally {
    Pop-Location
}
