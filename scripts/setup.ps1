param(
  [string]$ConfigPath,
  [string]$PreferredNode,
  [string[]]$FallbackNodes,
  [switch]$NoProxy,
  [switch]$Quiet,
  [switch]$Json,
  [switch]$AtLogon
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')

$config = Get-AnpConfig $ConfigPath
if ($PreferredNode) { $config.preferredNode = $PreferredNode }
if ($FallbackNodes -and $FallbackNodes.Count -gt 0) { $config.fallbackNodes = $FallbackNodes }

$steps = New-Object System.Collections.Generic.List[string]
function Step([string]$message) {
  $steps.Add($message) | Out-Null
  if (-not $Quiet -and -not $Json) { Write-Host $message }
}

$result = [ordered]@{
  ok           = $false
  selectedNode = ''
  proxyEnabled = $false
  youtube      = $null
  steps        = @()
  error        = ''
}

try {
  if ($AtLogon -and [int]$config.startupDelaySeconds -gt 0) {
    Start-Sleep -Seconds ([int]$config.startupDelaySeconds)
  }

  Step "[1/4] 启动客户端并等待端口 $($config.proxyPort)"
  if (-not (Start-AnpClient $config)) { throw "代理端口 $($config.proxyPort) 未就绪，请检查客户端是否需要登录" }

  Step '[2/4] 读取 Clash 控制器'
  $ctx = $null
  for ($i = 0; $i -lt 10; $i++) {
    $ctx = Get-ApexContext
    if ($ctx) { break }
    Start-Sleep -Seconds 1
  }
  if (-not $ctx) { throw '无法读取 Clash 控制器（客户端可能尚未完成初始化）' }

  Step "[3/4] 选择节点（首选 $($config.preferredNode)）"
  $selected = $null
  if ($ctx.Current -eq [string]$config.preferredNode) {
    $selected = $ctx.Current
    Step "  当前已是：$selected"
  } else {
    try {
      Set-ApexNode -Context $ctx -Node ([string]$config.preferredNode) | Out-Null
      Start-Sleep -Seconds 2
      if (Test-AnpProxy $config) {
        $selected = [string]$config.preferredNode
        Step "  已选择：$selected"
      } else {
        Start-Sleep -Seconds 4
        if (Test-AnpProxy $config) {
          $selected = [string]$config.preferredNode
          Step "  已选择：$selected（重试成功）"
        }
      }
    } catch {
      Step "  切换失败：$($_.Exception.Message)"
    }
  }
  if (-not $selected) {
    foreach ($node in @($config.fallbackNodes)) {
      try {
        Set-ApexNode -Context $ctx -Node ([string]$node) | Out-Null
        Start-Sleep -Seconds 2
        if (Test-AnpProxy $config) {
          $selected = [string]$node
          Step "  已改用：$selected"
          break
        }
      } catch { }
    }
  }
  if (-not $selected) { throw '所有候选节点都不可用，请检查订阅/登录' }
  $result.selectedNode = $selected

  if (-not $NoProxy) {
    Step '[4/4] 开启 Windows 系统代理'
    Set-AnpSystemProxy $true
    Start-Sleep -Milliseconds 800
    $result.proxyEnabled = $true
  }

  Step '验证 YouTube'
  $yt = Test-AnpYouTube $config
  $result.youtube = $yt
  if ($yt.code -ne '200') { throw "YouTube 验证失败，HTTP $($yt.code)" }

  Step ("完成：出口 {0} / {1}，YouTube TTFB {2}ms" -f $yt.ip, $yt.city, $yt.ttfbMs)
  $result.ok = $true
} catch {
  $result.error = $_.Exception.Message
  Step ("失败：$($result.error)")
} finally {
  $result.steps = @($steps)
}

try {
  $logDir = Join-Path (Get-AnpRoot) 'logs'
  if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }
  $jsonText = $result | ConvertTo-Json -Depth 8
  [IO.File]::WriteAllText((Join-Path $logDir 'last-setup.json'), $jsonText, (New-Object Text.UTF8Encoding($false)))
  $line = '{0} ok={1} node={2} error={3}' -f (Get-Date -Format o), $result.ok, $result.selectedNode, $result.error
  Add-Content -LiteralPath (Join-Path $logDir 'setup.log') -Value $line -Encoding UTF8
} catch { }
if ($Json) {
  $result | ConvertTo-Json -Depth 8
} else {
  if (-not $result.ok) { exit 1 }
}
