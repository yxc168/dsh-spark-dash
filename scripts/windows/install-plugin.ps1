$ErrorActionPreference = 'Continue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $here 'install-log.txt'
function Say($m) { $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m; Write-Host $line; Add-Content -Path $log -Value $line -Encoding UTF8 }

Say '=== spark-dash 插件安装 ==='
$homeDir = $env:USERPROFILE
$dshHome = Join-Path $homeDir '.dsh'
Say ("用户目录: " + $homeDir)
Say (".dsh 目录: " + $dshHome + " (存在: " + (Test-Path $dshHome) + ")")

if (-not (Test-Path $dshHome)) {
  Say '找不到 .dsh 目录：请先安装 DeepSeek Harness，并至少启动一次（让应用创建自己的 profile），然后重新运行本脚本。'
  exit 1
}

$profilesDir = Join-Path $dshHome 'profiles'
if (-not (Test-Path $profilesDir)) {
  Say '找不到 .dsh\profiles：请先启动一次 DeepSeek Harness。'
  exit 1
}

$candidates = Get-ChildItem $profilesDir -Directory | ForEach-Object {
  $pkg = Join-Path $_.FullName 'package.json'
  [pscustomobject]@{ Name = $_.Name; Path = $_.FullName; HasPkg = (Test-Path $pkg) }
}
Say ('发现 profile: ' + (($candidates | ForEach-Object { "$($_.Name)(package.json=$($_.HasPkg))" }) -join ', '))

$target = $candidates | Where-Object { $_.HasPkg -and $_.Name -eq 'desktop' } | Select-Object -First 1
if (-not $target) { $target = $candidates | Where-Object { $_.HasPkg } | Select-Object -First 1 }
if (-not $target) {
  Say '没有带 package.json 的 profile。请先启动一次 DeepSeek Harness 再运行。'
  exit 1
}
Say ('目标 profile: ' + $target.Path)

$tgz = Get-ChildItem $here -Filter 'dsh-spark-dash-*.tgz' | Sort-Object Name -Descending | Select-Object -First 1
if (-not $tgz) {
  $channel = 'https://ai.cangjiyuncang.cn/spark-dash-dist/latest.json'
  Say '同目录下没有插件包，改从分发服务器下载…'
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $meta = Invoke-RestMethod -Uri $channel -TimeoutSec 20
    $target = Join-Path $here ('dsh-spark-dash-' + $meta.version + '.tgz')
    $base = 'https://ai.cangjiyuncang.cn/spark-dash-dist/'
    Invoke-WebRequest -Uri ($base + $meta.tgz) -OutFile $target -TimeoutSec 120 -UseBasicParsing
    $sha = (Get-FileHash -Algorithm SHA256 $target).Hash.ToLower()
    if ($meta.sha256 -and $sha -ne $meta.sha256.ToLower()) { Say ('校验失败：期望 ' + $meta.sha256.Substring(0,12) + '… 实际 ' + $sha.Substring(0,12) + '…'); exit 1 }
    $tgz = Get-Item $target
    Say ('已下载并校验: ' + $tgz.Name)
  } catch {
    Say ('下载失败：' + $_.Exception.Message)
    Say '请把 dsh-spark-dash-*.tgz 和本脚本放在同一目录后重试。'
    exit 1
  }
}
Say ('插件包: ' + $tgz.Name + ' (' + [math]::Round($tgz.Length/1KB,1) + ' KB)')

$tmp = Join-Path $env:TEMP ('spark-dash-install-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $tmp | Out-Null
& tar -xzf $tgz.FullName -C $tmp 2>&1 | ForEach-Object { Say $_ }
$src = Join-Path $tmp 'package'
if (-not (Test-Path (Join-Path $src 'package.json'))) { Say '解包失败：没找到 package.json'; exit 1 }

$modules = Join-Path $target.Path 'node_modules'
New-Item -ItemType Directory -Path $modules -Force | Out-Null
$dest = Join-Path $modules 'dsh-spark-dash'
$backup = Join-Path $modules ('.dsh-spark-dash.bak-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
if (Test-Path $dest) { Move-Item $dest $backup; Say ('已备份旧版本到 ' + $backup) }
Copy-Item $src $dest -Recurse
$installed = (Get-Content (Join-Path $dest 'package.json') -Raw | ConvertFrom-Json).version
Say ('插件已复制到 ' + $dest + ' (版本 ' + $installed + ')')

$pkgPath = Join-Path $target.Path 'package.json'
$raw = Get-Content $pkgPath -Raw
try { $pkg = $raw | ConvertFrom-Json } catch { Say '目标 package.json 解析失败，未改动。'; exit 1 }
if (-not $pkg.dependencies) { $pkg | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{}) -Force }
$pkg.dependencies | Add-Member -NotePropertyName 'dsh-spark-dash' -NotePropertyValue ('file:' + ($dest -replace '\\','/')) -Force
if (-not $pkg.dsh) { $pkg | Add-Member -NotePropertyName dsh -NotePropertyValue ([pscustomobject]@{}) -Force }
if (-not $pkg.dsh.profile) { $pkg.dsh | Add-Member -NotePropertyName profile -NotePropertyValue ([pscustomobject]@{ bundles = @() }) -Force }
$bundles = @($pkg.dsh.profile.bundles)
if ($bundles -notcontains 'dsh-spark-dash') { $bundles += 'dsh-spark-dash' }
$pkg.dsh.profile.bundles = $bundles
Copy-Item $pkgPath ($pkgPath + '.bak-sparkdash') -Force
[System.IO.File]::WriteAllText($pkgPath, ($pkg | ConvertTo-Json -Depth 20), (New-Object System.Text.UTF8Encoding($false)))
Say ('已写入 profile 的 package.json（依赖 + bundles），原文件备份为 package.json.bak-sparkdash')

$stateDir = Join-Path $dshHome 'spark-dash'
New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
$gateway = @{ baseURL = 'https://ai.cangjiyuncang.cn/spark-dash-gateway' } | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $stateDir 'gateway.json'), $gateway, (New-Object System.Text.UTF8Encoding($false)))
Say '已写入授权网关地址: https://ai.cangjiyuncang.cn/spark-dash-gateway'

Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Say ''
Say '完成。请完全退出 DeepSeek Harness（托盘里选 Quit）后重新打开。'
Say '打开后：侧边栏应出现「Spark 管理」；具体工具名为 spark_status / spark_models / spark_dashboard。'
Say ('日志已保存到: ' + $log)
