param(
  [Parameter(Mandatory = $true)][int]$Enabled,
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')
$config = Get-AnpConfig $ConfigPath
$ok = $false
$errorText = ''
try {
  if ($Enabled -eq 1) {
    Register-AnpAutoStart $config | Out-Null
    $ok = Get-AnpTaskStatus $config
  } else {
    if (Get-AnpTaskStatus $config) { Unregister-AnpAutoStart $config | Out-Null }
    $ok = -not (Get-AnpTaskStatus $config)
  }
} catch {
  $errorText = $_.Exception.Message
}
[ordered]@{ ok = $ok; enabled = (Get-AnpTaskStatus $config); taskName = [string]$config.taskName; error = $errorText } | ConvertTo-Json -Depth 4
