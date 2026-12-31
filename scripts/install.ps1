# Install the native `alchemesh.exe` CLI and `alchemesh-mcp.exe` server from the latest GitHub Release (Windows x64;
# runs under emulation on Windows on Arm).
#
#   irm https://raw.githubusercontent.com/tupizz/alchemesh/main/scripts/install.ps1 | iex
#
# Env: ALCHEMESH_VERSION=v0.4.10 (default: latest), ALCHEMESH_INSTALL_DIR (default: %LOCALAPPDATA%\alchemesh\bin).
# Anywhere with Node 18+: run `npx -y alchemesh`.
$ErrorActionPreference = "Stop"

$Repo = "tupizz/alchemesh"
$Version = if ($env:ALCHEMESH_VERSION) { $env:ALCHEMESH_VERSION } else { "latest" }
$Dir = if ($env:ALCHEMESH_INSTALL_DIR) { $env:ALCHEMESH_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "alchemesh\bin" }
$Asset = "alchemesh-windows-x86_64.zip"
$Url = if ($Version -eq "latest") {
  "https://github.com/$Repo/releases/latest/download/$Asset"
} else {
  "https://github.com/$Repo/releases/download/$Version/$Asset"
}

$Tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("alchemesh-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $Tmp | Out-Null
try {
  Write-Host "alchemesh: downloading $Url"
  Invoke-WebRequest -Uri $Url -OutFile (Join-Path $Tmp $Asset) -UseBasicParsing
  $ChecksumUrl = $Url -replace '\.zip$', '.sha256'
  Invoke-WebRequest -Uri $ChecksumUrl -OutFile (Join-Path $Tmp "checksums") -UseBasicParsing
  $Digest = (Get-FileHash -Path (Join-Path $Tmp $Asset) -Algorithm SHA256).Hash
  if ((Get-Content (Join-Path $Tmp "checksums")) -notcontains "$Digest  $Asset") {
    throw "SHA-256 verification failed for $Asset"
  }
  $Package = Join-Path $Tmp "package"
  Expand-Archive -Path (Join-Path $Tmp $Asset) -DestinationPath $Package -Force
  New-Item -ItemType Directory -Path $Dir -Force | Out-Null
  foreach ($bin in "alchemesh.exe", "alchemesh-mcp.exe") {
    Copy-Item (Join-Path $Package $bin) (Join-Path $Dir $bin) -Force
    Write-Host "alchemesh: installed $(Join-Path $Dir $bin)"
  }
  # The programs read their data, such as the body of `person(...)`, from the folders beside them.
  Get-ChildItem $Package -Directory | Copy-Item -Destination $Dir -Recurse -Force
} finally {
  Remove-Item $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}

& (Join-Path $Dir "alchemesh.exe") --version
$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not ($UserPath -split ";" | Where-Object { $_ -eq $Dir })) {
  [Environment]::SetEnvironmentVariable("Path", "$UserPath;$Dir", "User")
  Write-Host "alchemesh: added $Dir to your user PATH (open a new terminal to use it)"
}
