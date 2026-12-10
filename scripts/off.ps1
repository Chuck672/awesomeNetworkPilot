param(
  [string]$ConfigPath,
  [switch]$StopClient,
  [switch]$Json
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')
$config = Get-AnpConfig $ConfigPath

$result = [ordered]@{ ok = $true; proxyEnabled = $false; clientStopped = $false }
Set-AnpSystemProxy $false
$result.proxyEnabled = Get-AnpSystemProxyEnabled
if ($StopClient) {
  Get-Process Apex, ApexCore -ErrorAction SilentlyContinue | Stop-Process -Force
  $result.clientStopped = $true
}

if ($Json) {
  $result | ConvertTo-Json -Depth 4
} else {
  if ($StopClient) { Write-Host '已关闭系统代理并停止客户端。' } else { Write-Host '已关闭系统代理（客户端仍在运行）。' }
}
