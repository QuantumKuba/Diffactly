# Builds the `diffactly` command-line tool on Windows and installs it.
# Usage: scripts\install-cli.ps1 [install-dir]   (default: %LOCALAPPDATA%\Programs\diffactly)
param([string]$Dest = "$env:LOCALAPPDATA\Programs\diffactly")
$ErrorActionPreference = "Stop"
$pkg = Join-Path $PSScriptRoot "..\DiffactlyKit"
swift build -c release --product diffactly --package-path $pkg
$bin = (swift build -c release --package-path $pkg --show-bin-path).Trim()
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
Copy-Item (Join-Path $bin "diffactly.exe") $Dest -Force
# The Swift runtime DLLs must sit next to the exe (or be on PATH).
$core = (Get-Command swiftCore.dll -ErrorAction SilentlyContinue)
if ($core) { Copy-Item (Join-Path (Split-Path $core.Source) "*.dll") $Dest -Force }
Write-Host "Installed diffactly to $Dest\diffactly.exe"
if (-not ($env:PATH -split ";" | Where-Object { $_ -eq $Dest })) {
  Write-Host "Note: add $Dest to your PATH (Settings > System > About > Advanced system settings > Environment Variables)"
}
