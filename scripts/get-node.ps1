# WeSplit (Windows): download a private copy of Node.js 22 LTS into this folder, so nothing needs installing.
# Called by "Start WeSplit (Windows).cmd" only when Node.js 22.13+ is not already on this computer.
# Downloads from nodejs.org, checks the SHA-256 checksum published there, and unpacks it into -Dest.
param([Parameter(Mandatory = $true)][string]$Dest)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # the progress bar makes downloads very slow in Windows PowerShell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
$base = 'https://nodejs.org/dist/latest-v22.x/'

$sums = (Invoke-WebRequest -UseBasicParsing -Uri ($base + 'SHASUMS256.txt')).Content
if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
$line = ($sums -split "`n" | Where-Object { $_ -match "\snode-v[\d.]+-win-$arch\.zip\s*$" } | Select-Object -First 1)
if (-not $line) { throw "Could not find a Node.js download for Windows $arch." }
$hash, $file = $line.Trim() -split '\s+'

$tmpDir = Join-Path ([IO.Path]::GetTempPath()) ('wesplit-node-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmpDir | Out-Null
try {
  $zip = Join-Path $tmpDir $file
  Write-Host "[wesplit] Downloading $file from nodejs.org ..."
  Invoke-WebRequest -UseBasicParsing -Uri ($base + $file) -OutFile $zip
  if ((Get-FileHash -Algorithm SHA256 -Path $zip).Hash.ToLower() -ne $hash.ToLower()) { throw 'The download is damaged (checksum mismatch). Please try again.' }
  Write-Host '[wesplit] Unpacking...'
  Expand-Archive -Path $zip -DestinationPath $tmpDir -Force
  $unpacked = Join-Path $tmpDir ([IO.Path]::GetFileNameWithoutExtension($file))
  $parent = Split-Path -Parent $Dest
  if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
  if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
  Move-Item -Path $unpacked -Destination $Dest
  Write-Host "[wesplit] Node.js ready: $Dest"
} finally {
  Remove-Item -Recurse -Force $tmpDir -ErrorAction SilentlyContinue
}
