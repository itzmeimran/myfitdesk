# Captures the network packets between this laptop and the eSSL device, then prints who the
# device tried to talk to (IP and port). Uses Windows' built-in pktmon. Run in an ADMIN PowerShell:
#
#   cd "C:\Users\user\Documents\my vault\FitDeskApp"
#   powershell -ExecutionPolicy Bypass -File scripts\capture-device-traffic.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\capture-device-traffic.ps1 -Seconds 180 -DeviceIp 192.168.29.83
#
# While it counts down, REBOOT THE DEVICE so its start-up connections are caught.
#
# What it can and cannot see: only packets that reach this laptop's network card, i.e. traffic the
# device sends TO this laptop (or broadcasts). Traffic from the device to the router or the internet
# does not pass through the laptop. It keeps only the first 256 bytes of each packet, so a face or
# fingerprint upload is never stored in full.

param(
  [string]$DeviceIp = "192.168.29.83",
  [int]$Seconds = 120,
  [string]$OutDir = "$env:TEMP\device-capture"
)

# Native commands such as `pktmon stop` write to stderr when there is nothing to stop; under "Stop"
# Windows PowerShell 5.1 turns that into a terminating error, so keep going and check results ourselves.
$ErrorActionPreference = "Continue"

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host "Run this in an ADMIN PowerShell (right-click PowerShell > Run as administrator)." -ForegroundColor Red; exit 1 }
if (-not (Get-Command pktmon -ErrorAction SilentlyContinue)) { Write-Host "pktmon is not available on this Windows." -ForegroundColor Red; exit 1 }

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$etl = Join-Path $OutDir "device.etl"
$txt = Join-Path $OutDir "device.txt"
Remove-Item $etl, $txt -ErrorAction SilentlyContinue

cmd /c "pktmon stop >nul 2>&1"
cmd /c "pktmon filter remove >nul 2>&1"
cmd /c "pktmon filter add DeviceOnly -i $DeviceIp >nul 2>&1"
if ($LASTEXITCODE -ne 0) { Write-Host "Could not add the packet filter for $DeviceIp." -ForegroundColor Red; exit 1 }
cmd /c "pktmon start --capture --pkt-size 256 --file-name `"$etl`" >nul 2>&1"
if ($LASTEXITCODE -ne 0) { Write-Host "pktmon could not start capturing." -ForegroundColor Red; exit 1 }

Write-Host ""
Write-Host "Capturing packets to/from $DeviceIp for $Seconds seconds." -ForegroundColor Green
Write-Host "NOW reboot the device, then wait." -ForegroundColor Yellow
for ($i = $Seconds; $i -gt 0; $i -= 10) {
  Write-Host ("  {0}s left..." -f $i)
  Start-Sleep -Seconds ([Math]::Min(10, $i))
}

cmd /c "pktmon stop >nul 2>&1"
cmd /c "pktmon etl2txt `"$etl`" -o `"$txt`" >nul 2>&1"

if (-not (Test-Path $txt)) { Write-Host "No capture file was produced." -ForegroundColor Red; exit 1 }

$lines = Get-Content $txt
Write-Host ""
Write-Host ("Captured {0} text lines. Full text: {1}" -f $lines.Count, $txt)

# Lines look like: "... IP 192.168.29.83.40123 > 192.168.29.53.8082: Flags [S], ..."
$pairs = @{}
foreach ($l in $lines) {
  if ($l -match '(\d{1,3}(?:\.\d{1,3}){3})\.(\d+)\s*>\s*(\d{1,3}(?:\.\d{1,3}){3})\.(\d+)') {
    $key = "{0}:{1} -> {2}:{3}" -f $Matches[1], $Matches[2], $Matches[3], $Matches[4]
    # Group by device->host:port only (ignore the device's changing source port)
    if ($Matches[1] -eq $DeviceIp) { $key = "device -> {0}:{1}" -f $Matches[3], $Matches[4] }
    elseif ($Matches[3] -eq $DeviceIp) { $key = "{0}:{1} -> device:{2}" -f $Matches[1], $Matches[2], $Matches[4] }
    if ($pairs.ContainsKey($key)) { $pairs[$key]++ } else { $pairs[$key] = 1 }
  }
}

Write-Host ""
if ($pairs.Count -eq 0) {
  Write-Host "No packets between the device and this laptop were seen." -ForegroundColor Yellow
  Write-Host "That means the device is not sending to this laptop at all (wrong address, other server, or it did not reconnect)."
} else {
  Write-Host "Who talked to whom (packet count):" -ForegroundColor Cyan
  $pairs.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object { Write-Host ("  {0,6}  {1}" -f $_.Value, $_.Key) }
}

Write-Host ""
Write-Host "Any HTTP request lines the device sent (first 256 bytes only):" -ForegroundColor Cyan
$lines | Select-String -Pattern '(GET|POST) /\S+ HTTP' | Select-Object -First 15 | ForEach-Object { Write-Host ("  " + $_.Line.Trim()) }

cmd /c "pktmon filter remove >nul 2>&1"
Write-Host ""
Write-Host "Done. Paste the 'Who talked to whom' block and the HTTP lines back to me." -ForegroundColor Green
