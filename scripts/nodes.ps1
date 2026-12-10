param([string]$ConfigPath)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')
$config = Get-AnpConfig $ConfigPath
$ctx = Get-ApexContext
if (-not $ctx) {
  [ordered]@{ ok = $false; error = '无法读取 Clash 控制器'; group = ''; current = ''; nodes = @() } | ConvertTo-Json -Depth 5
  exit 0
}
[ordered]@{
  ok      = $true
  group   = $ctx.Group
  current = $ctx.Current
  nodes   = @(Get-ApexNodes $ctx)
} | ConvertTo-Json -Depth 5
