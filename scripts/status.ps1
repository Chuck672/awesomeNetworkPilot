param([string]$ConfigPath)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')
$config = Get-AnpConfig $ConfigPath
Get-AnpStatus $config | ConvertTo-Json -Depth 5
