param(
  [Parameter(Mandatory = $true)][string]$Node,
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')
$config = Get-AnpConfig $ConfigPath
$ctx = Get-ApexContext
if (-not $ctx) { throw '无法读取 Clash 控制器' }
$known = @(Get-ApexNodes $ctx)
if ($known -notcontains $Node) { throw "节点不存在：$Node" }
Set-ApexNode -Context $ctx -Node $Node | Out-Null
Start-Sleep -Seconds 1
$fresh = Get-ApexContext
[ordered]@{ ok = $true; node = $Node; current = if ($fresh) { $fresh.Current } else { $Node } } | ConvertTo-Json -Depth 4
