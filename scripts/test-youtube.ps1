param(
  [string]$ConfigPath,
  [int]$TimeoutSec = 20
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')
$config = Get-AnpConfig $ConfigPath
Test-AnpYouTube -Config $config -TimeoutSec $TimeoutSec | ConvertTo-Json -Depth 4
