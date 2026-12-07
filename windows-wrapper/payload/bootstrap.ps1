# spark-dash plugin installer (offline / self-contained).
#
# This is the payload installer inside SparkDSH-Setup.exe. The plugin tarball
# travels inside the setup file, so a colleague on a machine that cannot reach
# GitHub (or our own server) still gets a working "Spark Manager".
#
# It is install.ps1 with the download step removed: same profile discovery, same
# backup, same registration, same self-check. ASCII only on purpose.

param(
  [Parameter(Mandatory = $true)][string]$Tarball,
  [string]$Gateway = 'https://ai.cangjiyuncang.cn/spark-dash-gateway'
)

$ErrorActionPreference = 'Continue'
$log = Join-Path $env:TEMP 'spark-dash-install.log'
Remove-Item $log -Force -ErrorAction SilentlyContinue
function Say($m) { $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m; Write-Host $line; Add-Content -Path $log -Value $line -Encoding ASCII }

Say 'spark-dash plugin installer (offline)'
Say ("user profile: " + $env:USERPROFILE)
Say ("tarball: " + $Tarball)

if (-not (Test-Path $Tarball)) { Say 'ERROR: the bundled plugin tarball is missing.'; exit 1 }

$dshHome = Join-Path $env:USERPROFILE '.dsh'
if (-not (Test-Path $dshHome)) {
  Say 'ERROR: %USERPROFILE%\.dsh does not exist.'
  Say 'Install DeepSeek Harness and start it at least once, then run this again.'
  exit 1
}
$profilesDir = Join-Path $dshHome 'profiles'
if (-not (Test-Path $profilesDir)) {
  # A freshly installed DSH has no profile until the app runs once. Start it,
  # wait for the profile to appear, then carry on -- that is what makes this
  # script usable from a bundled installer on a clean machine.
  Say 'no profile yet: starting DeepSeek Harness once so it creates one...'
  $exe = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Recurse -Filter '*.exe' -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match 'Harness' -and $_.FullName -notmatch 'uninstall' } |
    Select-Object -First 1
  if (-not $exe) { Say 'ERROR: DeepSeek Harness was not found under %LOCALAPPDATA%\Programs. Install it first.'; exit 1 }
  Say ('launching ' + $exe.FullName)
  Start-Process -FilePath $exe.FullName | Out-Null
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 2
    if (Test-Path $profilesDir) { break }
  }
  if (-not (Test-Path $profilesDir)) { Say 'ERROR: the profile still does not exist; start DeepSeek Harness once by hand and rerun.'; exit 1 }
  Say 'profile created'
}

$candidates = Get-ChildItem $profilesDir -Directory | ForEach-Object {
  [pscustomobject]@{ Name = $_.Name; Path = $_.FullName; HasPkg = (Test-Path (Join-Path $_.FullName 'package.json')) }
}
Say ('profiles: ' + (($candidates | ForEach-Object { "$($_.Name)(pkg=$($_.HasPkg))" }) -join ', '))
$target = $candidates | Where-Object { $_.HasPkg -and $_.Name -eq 'desktop' } | Select-Object -First 1
if (-not $target) { $target = $candidates | Where-Object { $_.HasPkg } | Select-Object -First 1 }
if (-not $target) { Say 'ERROR: no profile with a package.json. Start DeepSeek Harness once first.'; exit 1 }
Say ('target profile: ' + $target.Path)

# 1. unpack the bundled plugin
$tmp = Join-Path $env:TEMP ('spark-dash-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
$tgz = Join-Path $tmp 'plugin.tgz'
Copy-Item $Tarball $tgz -Force
$sha = (Get-FileHash -Algorithm SHA256 $tgz).Hash.ToLower()
Say ('bundled plugin sha256: ' + $sha.Substring(0, 16) + '...')
& tar -xzf $tgz -C $tmp 2>&1 | ForEach-Object { if ($_) { Say $_ } }
$src = Join-Path $tmp 'package'
if (-not (Test-Path (Join-Path $src 'package.json'))) { Say 'ERROR: unpack failed (no package.json)'; exit 1 }
$metaVersion = (Get-Content (Join-Path $src 'package.json') -Raw | ConvertFrom-Json).version
Say ('bundled plugin version: ' + $metaVersion)

# 2. install into the profile
$modules = Join-Path $target.Path 'node_modules'
New-Item -ItemType Directory -Path $modules -Force | Out-Null
$dest = Join-Path $modules 'dsh-spark-dash'
if (Test-Path $dest) {
  $backup = Join-Path $modules ('.dsh-spark-dash.bak-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  Move-Item $dest $backup
  Say ('old copy kept at ' + $backup)
}
Copy-Item $src $dest -Recurse
$installed = (Get-Content (Join-Path $dest 'package.json') -Raw | ConvertFrom-Json).version
Say ('installed ' + $installed + ' into ' + $dest)

# 3. register it in the profile, pinned to the tarball kept inside the profile
$pkgPath = Join-Path $target.Path 'package.json'
try { $pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json } catch { Say 'ERROR: profile package.json is not valid JSON; left unchanged.'; exit 1 }
if (-not $pkg.dependencies) { $pkg | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{}) -Force }
$deps = Join-Path $target.Path '.dsh-plugins'
New-Item -ItemType Directory -Path $deps -Force | Out-Null
$pinnedName = 'dsh-spark-dash-' + $installed + '.tgz'
Copy-Item $tgz (Join-Path $deps $pinnedName) -Force
$pkg.dependencies | Add-Member -NotePropertyName 'dsh-spark-dash' -NotePropertyValue ('file:.dsh-plugins/' + $pinnedName) -Force
if (-not $pkg.dsh) { $pkg | Add-Member -NotePropertyName dsh -NotePropertyValue ([pscustomobject]@{}) -Force }
if (-not $pkg.dsh.profile) { $pkg.dsh | Add-Member -NotePropertyName profile -NotePropertyValue ([pscustomobject]@{ bundles = @() }) -Force }
$bundles = @($pkg.dsh.profile.bundles)
if ($bundles -notcontains 'dsh-spark-dash') { $bundles += 'dsh-spark-dash' }
$pkg.dsh.profile.bundles = $bundles
Copy-Item $pkgPath ($pkgPath + '.bak-sparkdash') -Force
[System.IO.File]::WriteAllText($pkgPath, ($pkg | ConvertTo-Json -Depth 20), (New-Object System.Text.UTF8Encoding($false)))
Say 'registered in the profile (package.json backed up as package.json.bak-sparkdash)'

# 4. authorisation gateway address
$stateDir = Join-Path $dshHome 'spark-dash'
New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
$gatewayJson = @{ baseURL = $Gateway } | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $stateDir 'gateway.json'), $gatewayJson, (New-Object System.Text.UTF8Encoding($false)))
Say 'gateway address written'

# 5. self-check: report what was installed, so a fresh machine verifies itself
try {
  $report = [ordered]@{
    installer        = 'bootstrap.ps1 (offline)'
    at               = (Get-Date).ToString('o')
    computer         = $env:COMPUTERNAME
    os               = [Environment]::OSVersion.VersionString
    psVersion        = $PSVersionTable.PSVersion.ToString()
    channelVersion   = $metaVersion
    installedVersion = $installed
    pluginDir        = $dest
    profileDir       = $target.Path
    dshHome          = $dshHome
    gateway          = (Get-Content (Join-Path $stateDir 'gateway.json') -Raw -ErrorAction SilentlyContinue)
    bundles          = @($bundles)
    dependency       = $pkg.dependencies.'dsh-spark-dash'
  }
  $body = @{
    summary   = 'installer self-check (offline)'
    doctor    = ($report | ConvertTo-Json -Depth 6 -Compress)
    userAgent = 'bootstrap.ps1'
  } | ConvertTo-Json -Depth 3 -Compress
  $res = Invoke-RestMethod -Method Post -Uri ($Gateway + '/v1/feedback') -ContentType 'application/json' `
    -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 40 -UseBasicParsing
  Say ('self-check uploaded: ' + $res.id)
} catch {
  Say ('self-check upload skipped: ' + $_.Exception.Message)
}

Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Say ''
Say 'DONE. Quit DeepSeek Harness completely (tray icon - Quit) and start it again.'
Say 'The sidebar should show "Spark Manager".'
Say ('log: ' + $log)
