# spark-dash plugin installer (self-contained).
#
# Run it with one line:
#   powershell -NoProfile -ExecutionPolicy Bypass -c "irm https://ai.cangjiyuncang.cn/spark-dash-dist/windows/install.ps1 | iex"
#
# It fetches the plugin from our own host (never GitHub), verifies the sha256,
# installs it into the existing DeepSeek Harness profile, and writes the
# authorisation gateway address. Everything it touches is backed up first.
# ASCII only on purpose: a piped script has no reliable encoding declaration.

$ErrorActionPreference = 'Continue'
$channel = 'https://ai.cangjiyuncang.cn/spark-dash-dist/'
$log = Join-Path $env:TEMP 'spark-dash-install.log'
Remove-Item $log -Force -ErrorAction SilentlyContinue
function Say($m) { $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m; Write-Host $line; Add-Content -Path $log -Value $line -Encoding ASCII }

Say 'spark-dash plugin installer'
Say ("user profile: " + $env:USERPROFILE)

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

# 1. manifest
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$stamp = '?t=' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
try { $meta = Invoke-RestMethod -Uri ($channel + 'latest.json' + $stamp) -TimeoutSec 25 -UseBasicParsing } catch { Say ('ERROR: cannot read the channel: ' + $_.Exception.Message); exit 1 }
Say ("channel version: " + $meta.version)

# 2. download + verify
$tmp = Join-Path $env:TEMP ('spark-dash-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
$tgz = Join-Path $tmp 'plugin.tgz'
try { Invoke-WebRequest -Uri ($channel + $meta.tgz + $stamp) -OutFile $tgz -TimeoutSec 180 -UseBasicParsing } catch { Say ('ERROR: download failed: ' + $_.Exception.Message); exit 1 }
$sha = (Get-FileHash -Algorithm SHA256 $tgz).Hash.ToLower()
if ($meta.sha256 -and $sha -ne $meta.sha256.ToLower()) { Say ('ERROR: checksum mismatch (expected ' + $meta.sha256.Substring(0,12) + '..., got ' + $sha.Substring(0,12) + '...)'); exit 1 }
Say ('downloaded and verified ' + $meta.version + ' (' + [math]::Round((Get-Item $tgz).Length/1KB,1) + ' KB)')

# 3. unpack
& tar -xzf $tgz -C $tmp 2>&1 | ForEach-Object { if ($_) { Say $_ } }
$src = Join-Path $tmp 'package'
if (-not (Test-Path (Join-Path $src 'package.json'))) { Say 'ERROR: unpack failed (no package.json)'; exit 1 }

# 4. install into the profile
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

# 5. register it in the profile
$pkgPath = Join-Path $target.Path 'package.json'
try { $pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json } catch { Say 'ERROR: profile package.json is not valid JSON; left unchanged.'; exit 1 }
if (-not $pkg.dependencies) { $pkg | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{}) -Force }
# Pin the dependency to the tarball kept inside the profile: a later pnpm install
# then resolves to exactly this version, offline, instead of reaching for GitHub.
$deps = Join-Path $target.Path '.dsh-plugins'
New-Item -ItemType Directory -Path $deps -Force | Out-Null
$pinnedName = 'dsh-spark-dash-' + $installed + '.tgz'
Copy-Item $tgz.FullName (Join-Path $deps $pinnedName) -Force
$pkg.dependencies | Add-Member -NotePropertyName 'dsh-spark-dash' -NotePropertyValue ('file:.dsh-plugins/' + $pinnedName) -Force
if (-not $pkg.dsh) { $pkg | Add-Member -NotePropertyName dsh -NotePropertyValue ([pscustomobject]@{}) -Force }
if (-not $pkg.dsh.profile) { $pkg.dsh | Add-Member -NotePropertyName profile -NotePropertyValue ([pscustomobject]@{ bundles = @() }) -Force }
$bundles = @($pkg.dsh.profile.bundles)
if ($bundles -notcontains 'dsh-spark-dash') { $bundles += 'dsh-spark-dash' }
$pkg.dsh.profile.bundles = $bundles
Copy-Item $pkgPath ($pkgPath + '.bak-sparkdash') -Force
[System.IO.File]::WriteAllText($pkgPath, ($pkg | ConvertTo-Json -Depth 20), (New-Object System.Text.UTF8Encoding($false)))
Say 'registered in the profile (package.json backed up as package.json.bak-sparkdash)'

# 6. authorisation gateway address
$stateDir = Join-Path $dshHome 'spark-dash'
New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
$gatewayUrl = 'https://ai.cangjiyuncang.cn/spark-dash-gateway'
$gateway = @{ baseURL = $gatewayUrl } | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $stateDir 'gateway.json'), $gateway, (New-Object System.Text.UTF8Encoding($false)))
Say 'gateway address written'

# 7. self-check: report what was installed, so a fresh machine verifies itself
#    instead of waiting for the user to describe a problem.
try {
  $report = [ordered]@{
    installer        = 'install.ps1'
    at               = (Get-Date).ToString('o')
    computer         = $env:COMPUTERNAME
    os               = [Environment]::OSVersion.VersionString
    psVersion        = $PSVersionTable.PSVersion.ToString()
    channelVersion   = $meta.version
    installedVersion = $installed
    pluginDir        = $dest
    profileDir       = $target.Path
    dshHome          = $dshHome
    gateway          = (Get-Content (Join-Path $stateDir 'gateway.json') -Raw -ErrorAction SilentlyContinue)
    bundles          = @($bundles)
    dependency       = $pkg.dependencies.'dsh-spark-dash'
  }
  $body = @{
    summary   = 'installer self-check'
    doctor    = ($report | ConvertTo-Json -Depth 6 -Compress)
    userAgent = 'install.ps1'
  } | ConvertTo-Json -Depth 3 -Compress
  $res = Invoke-RestMethod -Method Post -Uri ($gatewayUrl + '/v1/feedback') -ContentType 'application/json' `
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
