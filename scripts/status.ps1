param([string]$ConfigPath)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')
. (Join-Path $PSScriptRoot 'lib\watch.ps1')
$config = Get-AnpConfig $ConfigPath
$status = Get-AnpStatus $config
$watchdog = Get-AnpWatchdogStatus
$status | Add-Member -NotePropertyName watchdog -NotePropertyValue $watchdog
$status | ConvertTo-Json -Depth 6
