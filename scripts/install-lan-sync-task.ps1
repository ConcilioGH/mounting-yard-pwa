[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$TaskName = "Concilio LAN Sync"
)

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$script = Join-Path $PSScriptRoot "lan-sync-server.js"
if (-not (Test-Path -LiteralPath $script -PathType Leaf)) { throw "LAN sync server not found: $script" }

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -DontStopOnIdleEnd `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$script`"" -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME

if ($PSCmdlet.ShouldProcess($TaskName, "Register Windows logon task")) {
    Register-ScheduledTask `
        -TaskName $TaskName `
        -Action $action `
        -Trigger $trigger `
        -Settings $settings `
        -Principal $principal `
        -Description "HTTPS LAN sync listener for Mounting Yard iPad assessments. Starts at logon; not a Windows Service." `
        -Force | Out-Null
    Write-Host "Installed: $TaskName (At logon)"
    Write-Host "Start now: schtasks /Run /TN `"$TaskName`""
    Write-Host "Or at the desk: npm run sync"
}
