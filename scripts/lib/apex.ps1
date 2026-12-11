# AwesomeNetworkPilot shared library (Windows / PowerShell 5.1+)
# Everything that talks to the client, Clash API, Windows proxy and Task Scheduler lives here.

try { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $OutputEncoding = [Text.Encoding]::UTF8 } catch { }

$script:AnpRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent

function Get-AnpRoot { return $script:AnpRoot }

function Get-AnpConfigPath {
  param([string]$Path)
  if ($Path) { return [IO.Path]::GetFullPath($Path) }
  return (Join-Path $script:AnpRoot 'config.json')
}

function Get-AnpDefaultConfig {
  return [ordered]@{
    clientExe           = 'D:\Program Files\龙猫云-官方版\Apex.exe'
    proxyHost           = '127.0.0.1'
    proxyPort           = 7890
    preferredNode       = '新加坡 01'
    fallbackNodes       = @('香港 18', '台湾 05', '美国 02')
    testUrl             = 'https://cp.cloudflare.com/generate_204'
    youtubeUrl          = 'https://www.youtube.com/'
    taskName            = 'AwesomeNetworkPilot Setup'
    startupDelaySeconds = 8
    uiPort              = 17777
    watchdogIntervalSeconds     = 60
    watchdogMinSpeedKbps        = 400
    watchdogReselectCooldownSeconds  = 180
    watchdogRestartCooldownSeconds   = 600
  }
}

function Get-AnpConfig {
  param([string]$Path)
  $config = Get-AnpDefaultConfig
  $file = Get-AnpConfigPath $Path
  if (Test-Path -LiteralPath $file) {
    try {
      $raw = Get-Content -LiteralPath $file -Raw -Encoding UTF8
      if ($raw.Trim()) {
        $json = $raw | ConvertFrom-Json
        foreach ($p in $json.PSObject.Properties) {
          $config[$p.Name] = $p.Value
        }
      }
    } catch {
      Write-Warning "读取配置失败，使用默认值：$($_.Exception.Message)"
    }
  }
  return $config
}

function Save-AnpConfig {
  param($Config, [string]$Path)
  $file = Get-AnpConfigPath $Path
  $dir = Split-Path $file -Parent
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $json = $Config | ConvertTo-Json -Depth 8
  [IO.File]::WriteAllText($file, $json, (New-Object Text.UTF8Encoding($false)))
  return $file
}

function Fix-AnpMojibake([string]$s) {
  if ([string]::IsNullOrEmpty($s)) { return $s }
  if ($s -match '[\u00C0-\u00FF]') {
    try {
      $bytes = [Text.Encoding]::GetEncoding(28591).GetBytes($s)
      $fixed = [Text.Encoding]::UTF8.GetString($bytes)
      if ($fixed -match '[\u4e00-\u9fff]') { return $fixed }
    } catch { }
  }
  return $s
}

function Get-ApexApiConfig {
  $proc = Get-Process ApexCore -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $proc) { return $null }
  if (-not ('MemScanAnp' -as [type])) {
    Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MemScanAnp {
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] public static extern IntPtr VirtualQueryEx(IntPtr h, IntPtr addr, out MEMORY_BASIC_INFORMATION mbi, UIntPtr len);
  [DllImport("kernel32.dll")] public static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, UIntPtr size, out UIntPtr read);
  [StructLayout(LayoutKind.Sequential)] public struct MEMORY_BASIC_INFORMATION {
    public IntPtr BaseAddress;
    public IntPtr AllocationBase;
    public uint AllocationProtect;
    public UIntPtr RegionSize;
    public uint State;
    public uint Protect;
    public uint Type;
  }
}
"@
  }
  $h = [MemScanAnp]::OpenProcess(0x0410, $false, $proc.Id)
  if ($h -eq [IntPtr]::Zero) { return $null }
  $addr = [uint64]0
  $end = [uint64]0x7FFFFFFEFFFF
  $mbi = New-Object MemScanAnp+MEMORY_BASIC_INFORMATION
  $pattern = '"external-controller":"'
  try {
    while ($addr -lt $end) {
      $r = [MemScanAnp]::VirtualQueryEx($h, [IntPtr][int64]$addr, [ref]$mbi, [UIntPtr]::new(48))
      if ($r -eq [IntPtr]::Zero) { break }
      $base = [uint64]$mbi.BaseAddress.ToInt64()
      $size = [uint64]$mbi.RegionSize
      if ($size -eq 0) { break }
      if (($mbi.State -eq 0x1000) -and (($mbi.Protect -band 0x101) -eq 0)) {
        $readSize = [Math]::Min($size, 33554432)
        $buf = New-Object byte[] $readSize
        $got = [UIntPtr]::Zero
        if ([MemScanAnp]::ReadProcessMemory($h, [IntPtr][int64]$base, $buf, [UIntPtr]::new($readSize), [ref]$got)) {
          $n = [int]$got.ToUInt64()
          if ($n -gt 0) {
            $txt = [Text.Encoding]::UTF8.GetString($buf, 0, $n)
            $idx = $txt.IndexOf($pattern, [StringComparison]::Ordinal)
            if ($idx -ge 0) {
              $snip = $txt.Substring($idx, [Math]::Min(500, $txt.Length - $idx))
              $m1 = [regex]::Match($snip, '"external-controller":"([^"]+)"')
              $m2 = [regex]::Match($snip, '"secret":"([^"]+)"')
              if ($m1.Success -and $m2.Success) {
                return @{ Controller = ('http://' + $m1.Groups[1].Value); Secret = $m2.Groups[1].Value; Port = 0 }
              }
            }
          }
        }
      }
      $addr = $base + $size
    }
  } finally {
    [MemScanAnp]::CloseHandle($h) | Out-Null
  }
  return $null
}

function Invoke-ApexApi {
  param($Context, [string]$Path, [string]$Method = 'Get', [string]$Body = '')
  $headers = @{ Authorization = "Bearer $($Context.Secret)" }
  $uri = $Context.Controller.TrimEnd('/') + $Path
  if ($Method -eq 'Get') {
    return Invoke-RestMethod -Uri $uri -Headers $headers -Method Get
  }
  return Invoke-RestMethod -Uri $uri -Headers $headers -Method $Method -Body ([Text.Encoding]::UTF8.GetBytes($Body)) -ContentType 'application/json; charset=utf-8'
}

function Get-ApexContext {
  $api = Get-ApexApiConfig
  if (-not $api) { return $null }
  $headers = @{ Authorization = "Bearer $($api.Secret)" }
  try {
    $proxies = (Invoke-RestMethod ($api.Controller + '/proxies') -Headers $headers).proxies
    $groupName = $null
    try {
      $rule = (Invoke-RestMethod ($api.Controller + '/rules') -Headers $headers).rules | Where-Object { $_.type -eq 'Match' } | Select-Object -First 1
      if ($rule -and $rule.proxy) { $groupName = Fix-AnpMojibake ([string]$rule.proxy) }
    } catch { }
    if (-not $groupName) {
      $candidate = $proxies.PSObject.Properties | Where-Object { $_.Value.type -eq 'Selector' } | Select-Object -First 1
      if ($candidate) { $groupName = Fix-AnpMojibake $candidate.Name }
    }
    if (-not $groupName) { return $null }
    $entry = $null
    foreach ($p in $proxies.PSObject.Properties) {
      if ((Fix-AnpMojibake $p.Name) -eq $groupName) { $entry = $p.Value; break }
    }
    if (-not $entry) { return $null }
    return [PSCustomObject]@{
      Controller = $api.Controller
      Secret     = $api.Secret
      Group      = $groupName
      Current    = Fix-AnpMojibake ([string]$entry.now)
      All        = @($entry.all | ForEach-Object { Fix-AnpMojibake $_ })
    }
  } catch {
    return $null
  }
}

function Get-ApexNodes {
  param($Context)
  if (-not $Context) { return @() }
  return @($Context.All | Where-Object {
    $_ -notmatch '^(PASS|PASS-RULE|REJECT|REJECT-DROP|DIRECT|COMPATIBLE|GLOBAL)$' -and
    $_ -notmatch '流量|到期|重置|订阅|网址|官网|剩余|自动选择|故障转移|负载均衡|节点选择'
  })
}

function Set-ApexNode {
  param($Context, [string]$Node)
  $body = '{"name":"' + ($Node -replace '\\', '\\\\' -replace '"', '\"') + '"}'
  return Invoke-ApexApi -Context $Context -Path ('/proxies/' + [uri]::EscapeDataString($Context.Group)) -Method Put -Body $body
}

function Test-AnpProxy {
  param($Config)
  $proxy = "http://$($Config.proxyHost):$($Config.proxyPort)"
  $out = & curl.exe -s -o NUL --max-time 12 -x $proxy -w '%{http_code}' $Config.testUrl 2>$null
  return @('200', '204') -contains ([string]$out).Trim()
}

function Test-AnpYouTube {
  param($Config, [int]$TimeoutSec = 20)
  $proxy = "http://$($Config.proxyHost):$($Config.proxyPort)"
  $raw = & curl.exe -s -o NUL --max-time $TimeoutSec -x $proxy -w '%{http_code} %{time_starttransfer}' $Config.youtubeUrl 2>$null
  $parts = ([string]$raw).Trim() -split '\s+'
  $result = [ordered]@{
    code   = if ($parts.Count -ge 1) { $parts[0] } else { '000' }
    ttfbMs = if ($parts.Count -ge 2) { [math]::Round([double]$parts[1] * 1000) } else { 0 }
    ip     = ''
    city   = ''
    org    = ''
  }
  try {
    $info = & curl.exe -s --max-time 10 -x $proxy 'https://ipinfo.io/json' 2>$null
    if ($info) {
      $j = $info | ConvertFrom-Json
      $result.ip = [string]$j.ip
      $result.city = [string]$j.city
      $result.org = [string]$j.org
    }
  } catch { }
  return [PSCustomObject]$result
}

function Set-AnpSystemProxy {
  param([bool]$Enabled)
  $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
  Set-ItemProperty $key ProxyEnable ([int]$Enabled)
  Add-Type -Namespace WinInet -Name AnpProxyNotify -MemberDefinition '[DllImport("wininet.dll", SetLastError=true)] public static extern bool InternetSetOption(IntPtr h, int o, IntPtr b, int l);' -ErrorAction SilentlyContinue
  [WinInet.AnpProxyNotify]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
  [WinInet.AnpProxyNotify]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
}

function Get-AnpSystemProxyEnabled {
  $v = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue).ProxyEnable
  return [int]$v -eq 1
}

function Start-AnpClient {
  param($Config)
  $core = Get-Process ApexCore -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $core) {
    if (-not (Test-Path -LiteralPath $Config.clientExe)) { throw "找不到客户端：$($Config.clientExe)" }
    Start-Process -FilePath $Config.clientExe
  }
  for ($i = 0; $i -lt 40; $i++) {
    if (Get-NetTCPConnection -State Listen -LocalPort ([int]$Config.proxyPort) -ErrorAction SilentlyContinue) { return $true }
    Start-Sleep -Seconds 1
  }
  return $false
}

function Test-AnpPort {
  param($Config)
  return [bool](Get-NetTCPConnection -State Listen -LocalPort ([int]$Config.proxyPort) -ErrorAction SilentlyContinue)
}

function Get-AnpStartupLink {
  param($Config)
  $name = ([string]$Config.taskName) -replace '[\\/:*?"<>|]', '_'
  return (Join-Path ([Environment]::GetFolderPath('Startup')) ($name + '.lnk'))
}

function Get-AnpTaskStatus {
  param($Config)
  return Test-Path -LiteralPath (Get-AnpStartupLink $Config)
}

function Register-AnpAutoStart {
  param($Config)
  $vbs = Join-Path $script:AnpRoot 'scripts\at-logon.vbs'
  if (-not (Test-Path -LiteralPath $vbs)) { throw "找不到启动脚本：$vbs" }
  $linkPath = Get-AnpStartupLink $Config
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($linkPath)
  $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
  $shortcut.Arguments = '"' + $vbs + '"'
  $shortcut.WorkingDirectory = $script:AnpRoot
  $shortcut.Description = 'AwesomeNetworkPilot auto setup'
  $shortcut.Save()
  return $true
}

function Unregister-AnpAutoStart {
  param($Config)
  $linkPath = Get-AnpStartupLink $Config
  if (Test-Path -LiteralPath $linkPath) { Remove-Item -LiteralPath $linkPath -Force }
  return $true
}

function Get-AnpStatus {
  param($Config)
  $ctx = $null
  try { $ctx = Get-ApexContext } catch { }
  $status = [ordered]@{
    clientRunning  = [bool](Get-Process ApexCore -ErrorAction SilentlyContinue)
    proxyListening = (Test-AnpPort $Config)
    systemProxy    = (Get-AnpSystemProxyEnabled)
    autoStart      = $false
    group          = ''
    currentNode    = ''
    nodeCount      = 0
    taskName       = [string]$Config.taskName
    proxy          = "$($Config.proxyHost):$($Config.proxyPort)"
  }
  try { $status.autoStart = Get-AnpTaskStatus $Config } catch { }
  if ($ctx) {
    $status.group = $ctx.Group
    $status.currentNode = $ctx.Current
    $status.nodeCount = @(Get-ApexNodes $ctx).Count
  }
  return [PSCustomObject]$status
}
