param(
  [string]$ConfigPath,
  [switch]$Watch,
  [int]$Seconds = 6
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')
$config = Get-AnpConfig $ConfigPath
$ctx = Get-ApexContext
if (-not $ctx) { throw '无法读取 Clash 控制器，请先启动客户端' }

$candidates = @($config.preferredNode) + @($config.fallbackNodes)
$sentinel = Join-Path $PSScriptRoot 'path-sentinel.ts'
$nodeArgs = @(
  $sentinel,
  $(if ($Watch) { '--watch' } else { '--once' }),
  '--controller', $ctx.Controller,
  '--secret', $ctx.Secret,
  '--candidates', ($candidates -join ','),
  '--seconds', [string]$Seconds
)

& node @nodeArgs
