# Watchdog helpers: speed probe and heartbeat status.

function Measure-AnpSpeed {
  param($Config, [int]$Seconds = 4)
  $proxy = "http://$($Config.proxyHost):$($Config.proxyPort)"
  $url = 'https://speed.cloudflare.com/__down?bytes=4000000'
  $raw = & curl.exe -s -o NUL --max-time $Seconds -x $proxy -w '%{speed_download} %{http_code}' $url 2>$null
  $parts = ([string]$raw).Trim() -split '\s+'
  $speed = 0.0
  $code = '000'
  if ($parts.Count -ge 2) { $speed = [double]$parts[0]; $code = $parts[1] }
  return [PSCustomObject]@{ speedBps = [double]$speed; code = [string]$code }
}

function Get-AnpWatchdogHeartbeatPath {
  return (Join-Path $script:AnpRoot 'logs\watchdog-heartbeat.json')
}

function Get-AnpWatchdogStatus {
  $path = Get-AnpWatchdogHeartbeatPath
  if (-not (Test-Path -LiteralPath $path)) {
    return [PSCustomObject]@{ running = $false; updatedAt = ''; speedKbps = 0; node = ''; lastAction = '' }
  }
  try {
    $hb = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
    $age = ((Get-Date) - [datetime]$hb.updatedAt).TotalSeconds
    return [PSCustomObject]@{
      running    = ($age -ge 0 -and $age -lt 120)
      updatedAt  = [string]$hb.updatedAt
      speedKbps  = [math]::Round([double]$hb.speedKbps)
      node       = [string]$hb.node
      lastAction = [string]$hb.lastAction
    }
  } catch {
    return [PSCustomObject]@{ running = $false; updatedAt = ''; speedKbps = 0; node = ''; lastAction = '' }
  }
}

function Write-AnpWatchdogHeartbeat {
  param($Config, [string]$Node, [double]$SpeedKbps, [string]$LastAction)
  $path = Get-AnpWatchdogHeartbeatPath
  $logDir = Split-Path $path -Parent
  if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }
  $hb = [ordered]@{
    updatedAt  = (Get-Date).ToString('o')
    speedKbps  = [math]::Round($SpeedKbps)
    node       = $Node
    lastAction = $LastAction
    port       = [int]$Config.proxyPort
  }
  [IO.File]::WriteAllText($path, ($hb | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
}

function Write-AnpWatchdogLog {
  param([string]$Message)
  $logFile = Join-Path $script:AnpRoot 'logs\watchdog.log'
  $logDir = Split-Path $logFile -Parent
  if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }
  $line = '{0} {1}' -f (Get-Date -Format o), $Message
  Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
}
