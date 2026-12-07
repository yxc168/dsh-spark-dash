# Force-install the newest Spark Manager regardless of where it lives.
#
# The plugin's own updater only trusts a profile layout, and a portable DSH install
# keeps the plugin under Documents\deepseek-harness\...\dsh-spark-dash instead. This
# script finds every copy the app might load and replaces it in place.
$ErrorActionPreference = 'Stop'
$channel = 'https://ai.cangjiyuncang.cn/spark-dash-dist/'
function Say($text) { Write-Host $text }

Say ('user profile: ' + $env:USERPROFILE)
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$stamp = '?t=' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$meta = Invoke-RestMethod -Uri ($channel + 'latest.json' + $stamp) -TimeoutSec 25 -UseBasicParsing
Say ('channel version: ' + $meta.version)

# every directory named dsh-spark-dash with our package.json inside it
$roots = @(
  (Join-Path $env:USERPROFILE '.dsh'),
  (Join-Path $env:USERPROFILE 'Documents\deepseek-harness'),
  (Join-Path $env:USERPROFILE 'deepseek-harness'),
  $env:APPDATA,
  $env:LOCALAPPDATA
) | Where-Object { $_ -and (Test-Path $_) }
$found = @()
foreach ($root in $roots) {
  Get-ChildItem $root -Directory -Recurse -Depth 5 -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq 'dsh-spark-dash' } |
    ForEach-Object {
      $manifest = Join-Path $_.FullName 'package.json'
      if (Test-Path $manifest) {
        try {
          $pkg = Get-Content $manifest -Raw | ConvertFrom-Json
          if ($pkg.name -eq 'dsh-spark-dash') { $found += $_.FullName }
        } catch { }
      }
    }
}
$found = $found | Sort-Object -Unique
if ($found.Count -eq 0) { Say 'ERROR: no dsh-spark-dash installation found; run install.ps1 first.'; exit 1 }
Say 'found:'
$found | ForEach-Object { Say ('  ' + $_) }

$tmp = Join-Path $env:TEMP ('spark-dash-upgrade-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
$tgz = Join-Path $tmp 'plugin.tgz'
Invoke-WebRequest -Uri ($channel + $meta.tgz + $stamp) -OutFile $tgz -TimeoutSec 180 -UseBasicParsing
$sha = (Get-FileHash -Algorithm SHA256 $tgz).Hash.ToLower()
if ($meta.sha256 -and $sha -ne $meta.sha256.ToLower()) { Say ('ERROR: checksum mismatch'); exit 1 }
Say ('verified ' + $meta.version)

$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
if (-not (Test-Path $tar)) { $tar = 'tar' }
& $tar -xzf $tgz -C $tmp
$src = Join-Path $tmp 'package'
if (-not (Test-Path (Join-Path $src 'package.json'))) { Say 'ERROR: unpack failed'; exit 1 }

foreach ($dir in $found) {
  $stamp2 = Get-Date -Format 'yyyyMMdd-HHmmss'
  Copy-Item $dir ($dir + '.bak-' + $stamp2) -Recurse -Force
  Get-ChildItem $dir -Force | Remove-Item -Recurse -Force
  Copy-Item (Join-Path $src '*') $dir -Recurse -Force
  $new = (Get-Content (Join-Path $dir 'package.json') -Raw | ConvertFrom-Json).version
  Say ('updated ' + $dir + ' -> ' + $new + ' (backup: ' + $dir + '.bak-' + $stamp2 + ')')
}

Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Say ''
Say 'DONE. Quit DeepSeek Harness completely (tray icon - Quit) and start it again.'
