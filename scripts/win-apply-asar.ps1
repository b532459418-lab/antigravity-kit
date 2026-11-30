param(
    [ValidateSet('patch', 'restore')]
    [string]$Mode = 'patch',

    [Parameter(Mandatory = $true)]
    [string]$SourceAsar,

    [Parameter(Mandatory = $true)]
    [string]$TargetAsar,

    [Parameter(Mandatory = $true)]
    [string]$BackupAsar,

    [Parameter(Mandatory = $true)]
    [string]$AppExe,

    [long]$ExpectedSize = 0,
    [string]$ExpectedSha256 = '',
    [string]$ExpectedVersion = '',
    [int]$DelaySeconds = 2,
    [switch]$WithCdpFlag,
    [string]$TaskName = 'AntigravityKitApplyAsar',

    [Parameter(Mandatory = $true)]
    [string]$LogFile
)

$ErrorActionPreference = 'Stop'
$AppDir = Split-Path -Path $AppExe -Parent
$TempAsar = "$TargetAsar.tmp"

function Write-Log {
    param([string]$Message)
    $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff')
    $logDir = Split-Path -Path $LogFile -Parent
    if ($logDir -and -not (Test-Path -LiteralPath $logDir)) {
        New-Item -ItemType Directory -Path $logDir -Force | Out-Null
    }
    Add-Content -Path $LogFile -Value "[$ts] $Message" -Encoding UTF8
}

function Start-AntigravityClient {
    if ($WithCdpFlag) {
        Write-Log "Launching Antigravity with --remote-debugging-port=0 from $AppExe..."
        Start-Process -FilePath $AppExe -ArgumentList '--remote-debugging-port=0' -WorkingDirectory $AppDir
    } else {
        Write-Log "Launching Antigravity from $AppExe..."
        Start-Process -FilePath $AppExe -WorkingDirectory $AppDir
    }
}

try {
    Write-Log "=== AntigravityKit detached script started (mode=$Mode) ==="

    if (-not (Test-Path -LiteralPath $AppExe)) {
        throw "Antigravity executable not found at $AppExe"
    }
    if ($ExpectedVersion) {
        $actualVer = (Get-Item -LiteralPath $AppExe).VersionInfo.FileVersion
        if ($actualVer -ne $ExpectedVersion) {
            throw "Version mismatch: expected $ExpectedVersion, got $actualVer"
        }
        Write-Log "Verified client version: $actualVer"
    }
    if (-not (Test-Path -LiteralPath $SourceAsar)) {
        throw "Source asar not found at $SourceAsar"
    }
    if ($Mode -eq 'patch' -and -not (Test-Path -LiteralPath $BackupAsar)) {
        throw "Clean backup missing at $BackupAsar"
    }

    $srcInfo = Get-Item -LiteralPath $SourceAsar
    $srcHash = (Get-FileHash -LiteralPath $SourceAsar -Algorithm SHA256).Hash.ToLower()
    Write-Log "Pre-flight source: size=$($srcInfo.Length), sha256=$srcHash"

    if ($ExpectedSize -gt 0 -and $srcInfo.Length -ne $ExpectedSize) {
        throw "Source size mismatch: expected $ExpectedSize, got $($srcInfo.Length)"
    }
    if ($ExpectedSha256 -and $srcHash -ne $ExpectedSha256.ToLower()) {
        throw "Source SHA-256 mismatch: expected $ExpectedSha256, got $srcHash"
    }

    if ($DelaySeconds -gt 0) {
        Write-Log "Waiting $DelaySeconds seconds before closing Antigravity..."
        Start-Sleep -Seconds $DelaySeconds
    }

    Write-Log 'Terminating Antigravity processes...'
    Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
        $remaining = Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue
        if (-not $remaining) {
            break
        }
        $remaining | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 300
    }
    Start-Sleep -Milliseconds 800
    Write-Log 'Antigravity processes exited.'

    $postHash = (Get-FileHash -LiteralPath $SourceAsar -Algorithm SHA256).Hash.ToLower()
    if ($postHash -ne $srcHash) {
        throw "Source file changed during execution: $postHash"
    }

    $replaced = $false
    $lastErr = $null
    for ($attempt = 1; $attempt -le 12; $attempt++) {
        try {
            if (Test-Path -LiteralPath $TempAsar) {
                Remove-Item -LiteralPath $TempAsar -Force -ErrorAction SilentlyContinue
            }
            Copy-Item -LiteralPath $SourceAsar -Destination $TempAsar -Force
            $tmpHash = (Get-FileHash -LiteralPath $TempAsar -Algorithm SHA256).Hash.ToLower()
            if ($tmpHash -ne $srcHash) {
                throw "Temp copy hash mismatch: $tmpHash"
            }
            Move-Item -LiteralPath $TempAsar -Destination $TargetAsar -Force
            $replaced = $true
            Write-Log "Replaced $TargetAsar on attempt $attempt."
            break
        } catch {
            $lastErr = $_
            Write-Log "Attempt $attempt failed: $($_.Exception.Message)"
            Start-Sleep -Milliseconds 500
        }
    }

    if (-not $replaced) {
        if ($Mode -eq 'patch' -and -not (Test-Path -LiteralPath $TargetAsar) -and (Test-Path -LiteralPath $BackupAsar)) {
            Copy-Item -LiteralPath $BackupAsar -Destination $TargetAsar -Force
            Write-Log 'Restored original app.asar from backup after failed replacement.'
        }
        throw "Failed to replace app.asar after retries: $($lastErr.Exception.Message)"
    }

    $finalInfo = Get-Item -LiteralPath $TargetAsar
    $finalHash = (Get-FileHash -LiteralPath $TargetAsar -Algorithm SHA256).Hash.ToLower()
    Write-Log "Installed verification: size=$($finalInfo.Length), sha256=$finalHash"
    if ($finalHash -ne $srcHash) {
        if ($Mode -eq 'patch' -and (Test-Path -LiteralPath $BackupAsar)) {
            Copy-Item -LiteralPath $BackupAsar -Destination $TargetAsar -Force
            Write-Log 'Installed verification mismatch; restored original app.asar from backup.'
        }
        throw "Installed file verification mismatch: $finalHash"
    }

    Start-AntigravityClient
    Write-Log "=== Completed (mode=$Mode) successfully ==="
} catch {
    Write-Log "ERROR: $($_.Exception.Message)"
    if (-not (Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $AppExe)) {
        Write-Log 'Attempting to relaunch Antigravity after error...'
        Start-AntigravityClient
    }
    exit 1
} finally {
    if ($TaskName) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    }
}
