# One command that collects everything needed to diagnose this machine.
#
# It uploads the facts to the authorisation gateway, so nothing depends on the
# plugin running, on screenshots, or on the user finding paths by hand.
$ErrorActionPreference = 'Continue'
$gateway = 'https://ai.cangjiyuncang.cn/spark-dash-gateway/v1/feedback'
$channel = 'https://ai.cangjiyuncang.cn/spark-dash-dist/latest.json'
function Say($text) { Write-Host $text }

$report = [ordered]@{
  doctor     = 1
  collectedAt = (Get-Date).ToString('o')
  computer   = $env:COMPUTERNAME
  user       = $env:USERNAME
  os         = (Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue).Caption
  osVersion  = [Environment]::OSVersion.VersionString
  psVersion  = $PSVersionTable.PSVersion.ToString()
  env        = [ordered]@{
    QWEN_API_KEY = [bool]$env:QWEN_API_KEY
    DEEPSEEK_API_KEY = [bool]$env:DEEPSEEK_API_KEY
    HOME = $env:USERPROFILE
  }
}

# 1. where the plugin lives, and which versions are on disk
$pluginDirs = @()
foreach ($root in @($env:USERPROFILE, "$env:USERPROFILE\Documents", $env:APPDATA, $env:LOCALAPPDATA)) {
  if (-not $root -or -not (Test-Path $root)) { continue }
  Get-ChildItem $root -Directory -Recurse -Depth 5 -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq 'dsh-spark-dash' } |
    ForEach-Object {
      $manifest = Join-Path $_.FullName 'package.json'
      if (Test-Path $manifest) {
        try {
          $pkg = Get-Content $manifest -Raw | ConvertFrom-Json
          if ($pkg.name -eq 'dsh-spark-dash') {
            $pluginDirs += [ordered]@{ dir = $_.FullName; version = $pkg.version; mtime = $_.LastWriteTime.ToString('o') }
          }
        } catch { }
      }
    }
}
$report.plugins = @($pluginDirs | Sort-Object { $_.dir } -Unique)

# 2. every cordis config DSH might read, with its content
$configs = @()
$roots = @("$env:USERPROFILE\.dsh", "$env:USERPROFILE\Documents\deepseek-harness", "$env:USERPROFILE\deepseek-harness", $env:APPDATA) | Where-Object { $_ -and (Test-Path $_) }
foreach ($root in $roots) {
  Get-ChildItem $root -File -Recurse -Depth 6 -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'cordis*.yml' -or $_.Name -like 'cordis*.yaml' } |
    ForEach-Object {
      $content = ''
      try { $content = (Get-Content $_.FullName -Raw -ErrorAction Stop) } catch { $content = '(unreadable)' }
      $configs += [ordered]@{
        file    = $_.FullName
        size    = $_.Length
        mtime   = $_.LastWriteTime.ToString('o')
        hasProvider = ($content -match 'dgx-spark-local')
        content = $content.Substring(0, [Math]::Min(4000, $content.Length))
      }
    }
}
$report.configs = @($configs)

# 3. every agent config the plugin would touch
$agentFiles = @()
foreach ($rel in @('.zcode\v2\config.json', '.zcode\v2\provider_config.json', '.hermes\config.yaml',
                   'AppData\Local\hermes\config.yaml', '.config\mimocode\mimocode.json')) {
  $path = Join-Path $env:USERPROFILE $rel
  if (Test-Path $path) {
    $text = ''
    try { $text = (Get-Content $path -Raw -ErrorAction Stop) } catch { }
    $agentFiles += [ordered]@{
      file = $path
      size = (Get-Item $path).Length
      hasProvider = ($text -match 'dgx-spark-local')
      content = $text.Substring(0, [Math]::Min(4000, $text.Length))
    }
  }
}
$report.agentFiles = @($agentFiles)

# 4. is the channel reachable from here
try {
  $meta = Invoke-RestMethod -Uri ($channel + '?t=' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) -TimeoutSec 20 -UseBasicParsing
  $report.channel = [ordered]@{ ok = $true; version = $meta.version }
} catch {
  $report.channel = [ordered]@{ ok = $false; error = $_.Exception.Message }
}

Say '--- collected ---'
Say ('plugins:  ' + ($report.plugins | ForEach-Object { $_.dir + ' (' + $_.version + ')' }) -join '; ')
Say ('configs:  ' + $report.configs.Count)
$report.configs | ForEach-Object { Say ('  ' + $_.file + '  provider=' + $_.hasProvider) }
Say ('agents:   ' + $report.agentFiles.Count)

$json = $report | ConvertTo-Json -Depth 8 -Compress
$body = @{ summary = 'doctor (windows)'; doctor = $json; userAgent = 'doctor.ps1' } | ConvertTo-Json -Depth 3 -Compress
try {
  $res = Invoke-RestMethod -Method Post -Uri $gateway -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 40
  Say ''
  Say ('uploaded: ' + $res.id)
  Say 'Report id above: send it over, it carries every path and config file.'
} catch {
  Say ''
  Say ('upload failed: ' + $_.Exception.Message)
  $out = Join-Path ([Environment]::GetFolderPath('Desktop')) 'spark-dash-doctor.json'
  $report | ConvertTo-Json -Depth 8 | Set-Content $out -Encoding UTF8
  Say ('saved instead: ' + $out)
}
