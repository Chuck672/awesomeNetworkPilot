$ErrorActionPreference = 'Stop'
$count = 0
$watchdogs = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*watchdog.ps1*' }
foreach ($process in $watchdogs) {
  Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  $count++
}
[ordered]@{ ok = $true; stopped = $count } | ConvertTo-Json -Depth 3
