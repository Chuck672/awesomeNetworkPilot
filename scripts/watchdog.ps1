param(
  [string]$ConfigPath,
  [switch]$AtLogon,
  [switch]$Quiet
)

$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'lib\apex.ps1')
. (Join-Path $PSScriptRoot 'lib\watch.ps1')

$config = Get-AnpConfig $ConfigPath
$lastReselect = [datetime]::MinValue
$lastRestart = [datetime]::MinValue

if ($AtLogon -and [int]$config.startupDelaySeconds -gt 0) {
  Start-Sleep -Seconds ([int]$config.startupDelaySeconds)
}

function Restart-AnpClient {
  param($Config)
  Get-Process Apex, ApexCore -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  Start-Process -FilePath $Config.clientExe
  for ($i = 0; $i -lt 40; $i++) {
    if (Test-AnpPort $Config) { break }
    Start-Sleep -Seconds 1
  }
  Start-Sleep -Seconds 3
  Set-AnpSystemProxy $true
}

Write-AnpWatchdogLog 'watchdog started'

while ($true) {
  $node = ''
  $action = ''

  try {
    if (-not (Test-AnpPort $config)) {
      Write-AnpWatchdogLog '客户端未运行，正在启动'
      Start-AnpClient $config | Out-Null
      $action = '客户端已启动'
    }

    if ((Test-AnpPort $config) -and -not (Get-AnpSystemProxyEnabled)) {
      Set-AnpSystemProxy $true
      Write-AnpWatchdogLog '系统代理被关闭，已重新开启'
      if (-not $action) { $action = '系统代理已重新开启' }
    }

    $ctx = Get-ApexContext
    if ($ctx) { $node = $ctx.Current }

    $probe = Measure-AnpSpeed -Config $config -Seconds 4
    $kbps = [math]::Round($probe.speedBps * 8 / 1000)

    if ($probe.code -eq '200' -and $kbps -ge [double]$config.watchdogMinSpeedKbps) {
      if (-not $action) { $action = 'ok' }
    } else {
      $now = Get-Date
      $sinceReselect = ($now - $lastReselect).TotalSeconds
      if ($sinceReselect -ge [int]$config.watchdogReselectCooldownSeconds) {
        if ($ctx) {
          $best = $null
          foreach ($candidate in (@($config.preferredNode) + @($config.fallbackNodes))) {
            try {
              Set-ApexNode -Context $ctx -Node ([string]$candidate) | Out-Null
              Start-Sleep -Milliseconds 1500
              $p = Measure-AnpSpeed -Config $config -Seconds 4
              $candidateKbps = $p.speedBps * 8 / 1000
              if ($p.code -eq '200' -and (-not $best -or $candidateKbps -gt $best.kbps)) {
                $best = [PSCustomObject]@{ node = [string]$candidate; kbps = [double]$candidateKbps }
              }
            } catch { }
          }
          $lastReselect = $now
          if ($best) {
            Set-ApexNode -Context $ctx -Node $best.node | Out-Null
            $node = $best.node
            $kbps = [math]::Round($best.kbps)
            $action = "重选节点 $($best.node) ($([math]::Round($best.kbps)) kbps)"
            Write-AnpWatchdogLog $action
          } else {
            $sinceRestart = ($now - $lastRestart).TotalSeconds
            if ($sinceRestart -ge [int]$config.watchdogRestartCooldownSeconds) {
              Write-AnpWatchdogLog '所有候选节点都不可用，重启客户端'
              Restart-AnpClient $config
              $lastRestart = $now
              $action = '已重启客户端'
            } else {
              $action = '候选节点均不可用，等待重启冷却'
            }
          }
        }
      } else {
        $action = '等待重选冷却'
      }
    }
  } catch {
    Write-AnpWatchdogLog ("watchdog error: " + $_.Exception.Message)
    $action = 'error'
  }

  try {
    Write-AnpWatchdogHeartbeat -Config $config -Node $node -SpeedKbps $kbps -LastAction $action
  } catch { }
  Start-Sleep -Seconds ([int]$config.watchdogIntervalSeconds)
}
