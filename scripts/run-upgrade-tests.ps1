# P1 升级测试矩阵（升级侧，P1b）。真实端到端：P0 正式包作为已安装 0.1.0，本次构建的 0.2.0 作为更新包。
# 覆盖：无包备份、完整升级（含迁移与启动器链路）、坏哈希/坏签名/路径穿越/schema 不兼容/旧版本拒绝、
#       备份失败中止、合法包但载荷无效时回退、中断事务阻止启动与恢复、三次独立备份、备份完整性、DB 已改变时的恢复还原。
# 所有测试数据仅在 .runtime/tests 下生成；不使用正式业务数据。
param(
  [string]$P0Zip = 'artifacts/P0-20261103-171208-273.zip',
  [string]$UpdaterExe = 'artifacts/maintenance/Updater/升级器.exe',
  [string]$LauncherExe = 'artifacts/maintenance/Launcher/Studio.exe',
  [string]$RollbackExe = 'artifacts/maintenance/Rollback/回滚器.exe',
  [string]$PrivateKey,
  [switch]$AllowDesktopTests,
  [int]$AppWaitSeconds = 8
)
$ErrorActionPreference = 'Stop'
if (!$AllowDesktopTests) { throw '此历史矩阵会启动可见桌面窗口，默认禁止。当前请运行 npm test、npm run test:review 与 C# Core.Tests；桌面验收需用户另行同意。' }
Set-Location (Split-Path $PSScriptRoot -Parent)
if (!$PrivateKey) { $PrivateKey = Join-Path $env:LOCALAPPDATA 'TimeDensityBuild/keys/timedensity-update-private.pem' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$workRoot = [System.IO.Path]::GetFullPath((Join-Path (Get-Location) ".runtime/tests/upgrade-$stamp"))
$pristine = Join-Path $workRoot 'pristine'
$snapshot = Join-Path $workRoot 'snapshot-0.1.0'
$script:Pass = 0; $script:Fail = 0
function Ok($msg) { $script:Pass++; Write-Host "PASS: $msg" }
function No($msg) { $script:Fail++; Write-Host "FAIL: $msg" -ForegroundColor Red }
function Assert($cond, $msg) { if ($cond) { Ok $msg } else { No $msg } }
function Step($msg) { Write-Host "`n== $msg ==" -ForegroundColor Cyan }
function Invoke-Cli([string]$exe, [string[]]$CliArgs) {
  $out = Join-Path $env:TEMP "td-cli-$([Guid]::NewGuid().ToString('N').Substring(0,8)).json"
  $err = "$out.err"
  $p = Start-Process -FilePath $exe -ArgumentList $CliArgs -Wait -PassThru -NoNewWindow -RedirectStandardOutput $out -RedirectStandardError $err
  $json = $null
  try { $json = (Get-Content $out -Raw | ConvertFrom-Json) } catch { }
  return @{Exit = $p.ExitCode; Json = $json; Err = (Get-Content $err -Raw -ErrorAction SilentlyContinue)}
}
function Get-DbInfo([string]$root) {
  $out = Join-Path $env:TEMP "td-db-$([Guid]::NewGuid().ToString('N').Substring(0,8)).json"
  $p = Start-Process -FilePath 'node' -ArgumentList @('tests/fixtures/check-db.mjs', $root) -Wait -PassThru -NoNewWindow -RedirectStandardOutput $out -RedirectStandardError "$out.err"
  if ($p.ExitCode -ne 0) { throw "check-db 失败：$(Get-Content "$out.err" -Raw)" }
  return Get-Content $out -Raw | ConvertFrom-Json
}
function Stop-TestProcesses([string]$ProcessName) {
  $prefix = [IO.Path]::GetFullPath($workRoot) + [IO.Path]::DirectorySeparatorChar
  Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | ForEach-Object {
    try { if ($_.Path -and [IO.Path]::GetFullPath($_.Path).StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } } catch { }
  }
}
function New-PrincipalRoot([string]$path) {
  if (Test-Path $path) { Remove-Item $path -Recurse -Force }
  Expand-Archive -LiteralPath $P0Zip -DestinationPath $path -Force
  Copy-Item -LiteralPath $UpdaterExe -Destination (Join-Path $path '升级器.exe') -Force
  Copy-Item -LiteralPath $LauncherExe -Destination (Join-Path $path 'Studio.exe') -Force
  Copy-Item -LiteralPath $RollbackExe -Destination (Join-Path $path '回滚器.exe') -Force
  Start-Process -FilePath (Join-Path $path 'Studio.exe')
  Start-Sleep -Seconds $AppWaitSeconds
  Stop-TestProcesses 'TimeDensityApp'
  Start-Sleep -Seconds 2
  New-Item -ItemType Directory -Path (Join-Path $path 'updates') -Force | Out-Null
}
function New-TestRoot([string]$name) {
  $path = Join-Path $workRoot $name
  if (Test-Path $path) { Remove-Item $path -Recurse -Force }
  Copy-Item -LiteralPath $snapshot -Destination $path -Recurse -Force
  return $path
}
# 构造测试更新包：good=合法；其余为各类违规（签名有效但内容/清单/结构有问题，或签名密钥不同）
function New-TestPackage([string]$OutFile, [string]$Mutation) {
  $payload = Join-Path $env:TEMP "td-payload-$([Guid]::NewGuid().ToString('N').Substring(0,8))"
  New-Item -ItemType Directory -Path $payload -Force | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $payload 'TimeDensityApp.exe'), 'dummy-exe-' + $Mutation)
  New-Item -ItemType Directory -Path (Join-Path $payload 'resources') -Force | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $payload 'resources/app.asar'), 'dummy-asar')
  $exeHash = (Get-FileHash (Join-Path $payload 'TimeDensityApp.exe') -Algorithm SHA256).Hash.ToLowerInvariant()
  $asarHash = (Get-FileHash (Join-Path $payload 'resources/app.asar') -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($Mutation -eq 'badHash') { $exeHash = '0' * 64 }
  $manifest = [ordered]@{
    productId = 'timedensity-studio'; appVersion = '0.2.0'; schemaTarget = 2; schemaSourceMin = 1
    schemaReadMin = 1; schemaReadMax = 2; schemaWriteMin = 2; schemaWriteMax = 2
    updaterMinVersion = '0.2.0'; platform = 'win-x64'
    files = @(@{path = 'payload/TimeDensityApp.exe'; sha256 = $exeHash}, @{path = 'payload/resources/app.asar'; sha256 = $asarHash})
  }
  if ($Mutation -eq 'schemaIncompatible') { $manifest.schemaSourceMin = 2; $manifest.schemaReadMin = 2 }
  if ($Mutation -eq 'oldVersion') { $manifest.appVersion = '0.1.0' }
  $manifestBytes = [Text.UTF8Encoding]::new($false).GetBytes(($manifest | ConvertTo-Json -Depth 5))
  $keyPem = [System.IO.File]::ReadAllText($PrivateKey)
  if ($Mutation -eq 'badSignature') {
    $eph = [System.Security.Cryptography.RSA]::Create(2048)
    $keyPem = -join [System.Security.Cryptography.PemEncoding]::Write('PRIVATE KEY', $eph.ExportPkcs8PrivateKey())
  }
  $rsa = [System.Security.Cryptography.RSA]::Create(); $rsa.ImportFromPem($keyPem)
  $sig = [Convert]::ToBase64String($rsa.SignData($manifestBytes, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1))
  if (Test-Path $OutFile) { Remove-Item $OutFile -Force }
  New-Item -ItemType Directory -Path (Split-Path $OutFile) -Force | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::Open($OutFile, 'Create')
  try {
    $e = $zip.CreateEntry('release-manifest.json'); $s = $e.Open(); $s.Write($manifestBytes, 0, $manifestBytes.Length); $s.Close()
    $sigBytes = [Text.Encoding]::ASCII.GetBytes($sig)
    $e = $zip.CreateEntry('release-manifest.sig'); $s = $e.Open(); $s.Write($sigBytes, 0, $sigBytes.Length); $s.Close()
    foreach ($f in Get-ChildItem -LiteralPath $payload -Recurse -File) {
      $rel = $f.FullName.Substring($payload.Length).TrimStart('\').Replace('\', '/')
      $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
      $e = $zip.CreateEntry("payload/$rel"); $s = $e.Open(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
    }
    if ($Mutation -eq 'traversal') {
      $evil = [Text.Encoding]::UTF8.GetBytes('evil')
      $e = $zip.CreateEntry('payload/../data/evil.txt'); $s = $e.Open(); $s.Write($evil, 0, $evil.Length); $s.Close()
    }
  } finally { $zip.Dispose() }
  Remove-Item $payload -Recurse -Force
  return $OutFile
}

Step "准备：解压 P0 正式包并用 P0 程序真实创建 schema 1 数据库，然后做 0.1.0 快照"
New-PrincipalRoot $pristine
$db = Get-DbInfo $pristine
Assert ($db.exists -and $db.schema -eq 1) "pristine 根目录：P0 程序创建 schema 1 库（ledger=$($db.ledger -join ','))"
# 预置一条用户配置（模拟 0.1.0 用户保存过时区），用于验证升级后配置保留
node tests/fixtures/check-db.mjs $pristine --set-timezone UTC | Out-Null
Copy-Item -LiteralPath $pristine -Destination $snapshot -Recurse -Force
$updaterInRoot = Join-Path $pristine '升级器.exe'

Step "T1 打开升级器但没有更新包：仍先完整备份，不改版本"
$r = Invoke-Cli $updaterInRoot @('backup', '--reason', 'matrix-no-package')
Assert ($r.Exit -eq 0 -and $r.Json.ok) "T1 备份成功（$($r.Json.backupId)）"
$status = Invoke-Cli $updaterInRoot @('status')
Assert ($status.Json.currentVersion -eq '0.1.0' -and $status.Json.currentSchema -eq 1) "T1 版本与 schema 未变"

Step "T2 完整升级 0.1.0 -> 0.2.0（真实更新包，含迁移与启动器链路）"
$goodPkg = Join-Path $workRoot 'TimeDensity-Studio-v0.2.0-update.zip'
& (Join-Path $PSScriptRoot 'build-update.ps1') -Version '0.2.0' -Output $goodPkg | Out-Null
Copy-Item -LiteralPath $goodPkg -Destination (Join-Path $pristine 'updates/TimeDensity-Studio-v0.2.0-update.zip') -Force
$r = Invoke-Cli $updaterInRoot @('upgrade', '--latest', '--wait', '5')
if ($r.Exit -ne 0 -or !$r.Json.ok) { No "T2 升级命令失败：$($r.Json.message)"; $r.Json.log | ForEach-Object { Write-Host "    $_" } } else {
  Ok "T2 升级命令成功（$($r.Json.fromVersion) -> $($r.Json.toVersion)）"
  $status = Invoke-Cli $updaterInRoot @('status')
  Assert ($status.Json.currentVersion -eq '0.2.0') "T2 state/current.json 指向 0.2.0"
  Assert ($status.Json.currentSchema -eq 2) "T2 数据库已迁移到 schema 2"
  Assert (-not $status.Json.openTransaction) "T2 事务已完成"
  Assert (Test-Path (Join-Path $pristine 'app/releases/0.1.0/TimeDensityApp.exe')) "T2 旧版本 release 保留（可回滚）"
  Assert (Test-Path (Join-Path $pristine 'app/releases/0.2.0/TimeDensityApp.exe')) "T2 新版本 release 就位"
  $db = Get-DbInfo $pristine
  Assert ($db.timezone -eq 'UTC') "T2 用户配置（UTC）在迁移后保留"
  Assert ($status.Json.backups.Count -ge 2) "T2 升级前已生成可验证备份"
  Start-Process -FilePath (Join-Path $pristine 'Studio.exe')
  Start-Sleep -Seconds $AppWaitSeconds
  Assert ((Get-Process -Name 'TimeDensityApp' -ErrorAction SilentlyContinue) -ne $null) "T2 启动器经新指针启动 0.2.0"
  Stop-TestProcesses 'TimeDensityApp'
  Start-Sleep -Seconds 2
}

Step "T3-T7 各类无效更新包必须被拒绝，且现场不被破坏（在 0.1.0 新鲜根上）"
$root37 = New-TestRoot 'blocked'
foreach ($mutation in @('badHash', 'badSignature', 'traversal', 'schemaIncompatible', 'oldVersion')) {
  $pkg = New-TestPackage (Join-Path $workRoot "pkg-$mutation.zip") $mutation
  $r = Invoke-Cli (Join-Path $root37 '升级器.exe') @('upgrade', $pkg, '--wait', '5')
  $status = Invoke-Cli (Join-Path $root37 '升级器.exe') @('status')
  Assert ($r.Exit -ne 0 -and !$r.Json.ok -and $status.Json.currentVersion -eq '0.1.0' -and $status.Json.currentSchema -eq 1) "T-$mutation 被拒绝且版本/schema 未变（$($r.Json.message)）"
}
Assert (-not (Test-Path (Join-Path $root37 'data/evil.txt'))) "T3-T7 无路径穿越写入"

Step "T8 备份失败（backups 被文件占用）必须在中止升级前失败，现场不动"
$root8 = New-TestRoot 'backupfail'
Remove-Item -LiteralPath (Join-Path $root8 'backups') -Recurse -Force
[System.IO.File]::WriteAllText((Join-Path $root8 'backups'), 'not-a-directory')
$goodPkg8 = Join-Path $workRoot 'pkg-for-backupfail.zip'
New-TestPackage $goodPkg8 'good' | Out-Null
# 用真实载荷包（签名与哈希均合法）才能走到备份步骤之后
Copy-Item -LiteralPath $goodPkg -Destination $goodPkg8 -Force
$r = Invoke-Cli (Join-Path $root8 '升级器.exe') @('upgrade', $goodPkg8, '--wait', '5')
Assert ($r.Exit -ne 0 -and !$r.Json.ok) "T8 升级被中止：$($r.Json.message)"
$status = Invoke-Cli (Join-Path $root8 '升级器.exe') @('status')
Assert ($status.Json.currentVersion -eq '0.1.0' -and $status.Json.currentSchema -eq 1) "T8 版本与 schema 未变"
Assert (-not (Test-Path (Join-Path $root8 'app/releases/0.2.0'))) "T8 未出现新版本目录"

Step "T9 合法签名但载荷无效：升级必须在迁移前失败并回退"
$root9 = New-TestRoot 'dummypayload'
$dummyPkg = New-TestPackage (Join-Path $workRoot 'pkg-dummy.zip') 'good'
$r = Invoke-Cli (Join-Path $root9 '升级器.exe') @('upgrade', $dummyPkg, '--wait', '5')
Assert ($r.Exit -ne 0 -and !$r.Json.ok) "T9 升级失败并被报告：$($r.Json.message)"
$status = Invoke-Cli (Join-Path $root9 '升级器.exe') @('status')
Assert ($status.Json.currentVersion -eq '0.1.0' -and $status.Json.currentSchema -eq 1) "T9 回退后仍指向 0.1.0 且 schema 1"
Assert (-not $status.Json.openTransaction) "T9 事务已回滚"
Assert (-not (Test-Path (Join-Path $root9 'app/releases/0.2.0'))) "T9 失败的新版本目录已清理"

Step "T10 中断事务：启动器拒绝启动；恢复后恢复正常"
$root10 = New-TestRoot 'interrupted'
$stateFile = Join-Path $root10 'state/current.json'
[System.IO.File]::WriteAllText($stateFile, '{"currentVersion":"0.1.0","lastGoodVersion":null,"transactionState":"upgrading"}')
New-Item -ItemType Directory -Path (Join-Path $root10 'state/transactions') -Force | Out-Null
[System.IO.File]::WriteAllText((Join-Path $root10 'state/transactions/tx-matrix-test.json'), '{"id":"tx-matrix-test","state":"InProgress","startedAt":"2026-11-03T00:00:00Z","fromVersion":"0.1.0","toVersion":"0.2.0","fromSchema":1,"toSchema":2,"backupId":"none","dbChanged":false,"pointerSwitched":false,"steps":[]}')
Start-Process -FilePath (Join-Path $root10 'Studio.exe')
Start-Sleep -Seconds 5
Assert ((Get-Process -Name 'TimeDensityApp' -ErrorAction SilentlyContinue) -eq $null) "T10 启动器被中断事务阻止（未启动主程序）"
Stop-TestProcesses 'Studio'
Start-Sleep -Seconds 2
$r = Invoke-Cli (Join-Path $root10 '升级器.exe') @('recover')
Assert ($r.Exit -eq 0 -and $r.Json.ok) "T10 恢复执行成功：$($r.Json.message)"
$state = Get-Content $stateFile -Raw | ConvertFrom-Json
Assert ($state.transactionState -eq 'idle' -and $state.currentVersion -eq '0.1.0') "T10 恢复后指针回到 idle/0.1.0"
Start-Process -FilePath (Join-Path $root10 'Studio.exe')
Start-Sleep -Seconds $AppWaitSeconds
Assert ((Get-Process -Name 'TimeDensityApp' -ErrorAction SilentlyContinue) -ne $null) "T10 恢复后启动器可正常启动"
Stop-TestProcesses 'TimeDensityApp'
Start-Sleep -Seconds 2

Step "T11 反复启动升级器 3 次：产生 3 份可区分、可验证的独立备份"
$before = (Invoke-Cli $updaterInRoot @('status')).Json.backups.Count
$ids = @()
foreach ($i in 1..3) {
  $r = Invoke-Cli $updaterInRoot @('backup', '--reason', "matrix-repeat-$i")
  if ($r.Exit -eq 0 -and $r.Json.ok) { $ids += $r.Json.backupId } else { No "T11 第 $i 次备份失败：$($r.Json.message)" }
}
Assert ($ids.Count -eq 3 -and (($ids | Select-Object -Unique).Count -eq 3)) "T11 三次备份 ID 互不相同"
$after = (Invoke-Cli $updaterInRoot @('status')).Json.backups
Assert ($after.Count -eq $before + 3) "T11 备份数 $before -> $($after.Count)"
$allExist = $true
foreach ($id in $ids) { if (!(Test-Path (Join-Path $pristine "backups/$id.zip"))) { $allExist = $false } }
Assert $allExist "T11 三份备份 ZIP 均存在"
Assert ($after.Count -le 5) "T11 保留策略生效（<=5 份）：实际 $($after.Count)"

Step "T12 备份完整性：逐文件 SHA-256 与清单一致"
$latest = $ids[-1]
$zip = Join-Path $pristine "backups/$latest.zip"
$zipRead = [System.IO.Compression.ZipFile]::OpenRead($zip)
$reader = New-Object System.IO.StreamReader($zipRead.GetEntry('manifest.json').Open())
$manifest = $reader.ReadToEnd() | ConvertFrom-Json
$reader.Close(); $zipRead.Dispose()
$hashOk = $true
foreach ($f in $manifest.files) {
  $z = [System.IO.Compression.ZipFile]::OpenRead($zip)
  $entry = $z.GetEntry($f.path)
  if ($entry -eq $null) { $hashOk = $false; $z.Dispose(); break }
  $ms = New-Object System.IO.MemoryStream
  $entry.Open().CopyTo($ms)
  $ms.Position = 0
  $actual = (Get-FileHash -InputStream $ms -Algorithm SHA256).Hash.ToLowerInvariant()
  $z.Dispose()
  if ($actual -ne $f.sha256) { $hashOk = $false; break }
}
Assert $hashOk "T12 备份内每个文件 SHA-256 与清单一致（$($manifest.files.Count) 个文件）"
$live = Get-DbInfo $pristine
Assert ($manifest.schema -eq $live.schema -and $manifest.appVersion -eq '0.2.0') "T12 清单记录的 schema/版本与恢复源一致"

Step "T13 中断事务且数据库已改变：恢复必须从升级前备份还原数据"
$root13 = New-TestRoot 'dbchanged'
$r = Invoke-Cli (Join-Path $root13 '升级器.exe') @('backup', '--reason', 'matrix-pre-recover')
$backupId = $r.Json.backupId
Assert ($r.Json.ok) "T13 预恢复备份成功（$backupId）"
[System.IO.File]::WriteAllText((Join-Path $root13 'data/attachments/after-backup.txt'), 'created-after-backup')
[System.IO.File]::WriteAllText((Join-Path $root13 'state/current.json'), '{"currentVersion":"0.2.0","lastGoodVersion":"0.1.0","transactionState":"upgrading"}')
[System.IO.File]::WriteAllText((Join-Path $root13 'state/transactions/tx-matrix-db.json'), (@{id='tx-matrix-db';state='InProgress';startedAt='2026-11-03T00:00:00Z';fromVersion='0.1.0';toVersion='0.2.0';fromSchema=1;toSchema=2;backupId=$backupId;dbChanged=$true;pointerSwitched=$true;steps=@()} | ConvertTo-Json -Depth 5))
$r = Invoke-Cli (Join-Path $root13 '升级器.exe') @('recover')
Assert ($r.Exit -eq 0 -and $r.Json.ok) "T13 恢复执行成功"
$state = Get-Content (Join-Path $root13 'state/current.json') -Raw | ConvertFrom-Json
Assert ($state.currentVersion -eq '0.1.0' -and $state.transactionState -eq 'idle') "T13 指针指回 0.1.0/idle"
Assert (-not (Test-Path (Join-Path $root13 'data/attachments/after-backup.txt'))) "T13 备份后新增的文件已被还原（数据回到升级前快照）"
$db = Get-DbInfo $root13
Assert ($db.schema -eq 1) "T13 数据库 schema 回到 1"

Step "R0 准备：构建 0.2.1 程序-only 变体更新包（同 schema 2，用于模式 A 与 last-good）"
$variantDir = Join-Path $workRoot 'variant-021'
$variantInfo = node tests/fixtures/make-release-variant.mjs --source 'artifacts/electron/win-unpacked' --out $variantDir --version 0.2.1 | ConvertFrom-Json
Assert ($variantInfo.ok -and $variantInfo.version -eq '0.2.1') "R0 变体发布目录生成（$($variantInfo.fromVersion) -> 0.2.1）"
$pkg021 = Join-Path $workRoot 'TimeDensity-Studio-v0.2.1-update.zip'
& (Join-Path $PSScriptRoot 'build-update.ps1') -Version '0.2.1' -Source $variantDir -Output $pkg021 -AllowVersionMismatch | Out-Null
Assert (Test-Path $pkg021) "R0 0.2.1 签名更新包生成"

Step "R1 模式 A：0.2.0 -> 0.2.1（程序-only）后仅回滚程序到 0.2.0，数据保留"
$rootR1 = New-TestRoot 'rollback-a'
$updaterR1 = Join-Path $rootR1 '升级器.exe'
$r = Invoke-Cli $updaterR1 @('upgrade', $goodPkg, '--wait', '5')
Assert ($r.Exit -eq 0 -and $r.Json.ok) "R1 先升级到 0.2.0：$($r.Json.message)"
$r = Invoke-Cli $updaterR1 @('upgrade', $pkg021, '--wait', '5')
Assert ($r.Exit -eq 0 -and $r.Json.ok) "R1 再升级到 0.2.1（schema 不变）：$($r.Json.message)"
$db = Get-DbInfo $rootR1
Assert ($db.schema -eq 2 -and $db.timezone -eq 'UTC') "R1 0.2.1 上 schema 2 与配置保留"
[System.IO.File]::WriteAllText((Join-Path $rootR1 'data/attachments/after-021.txt'), 'upgrade-021-data')
$r = Invoke-Cli (Join-Path $rootR1 '回滚器.exe') @('rollback', 'program', '0.2.0')
Assert ($r.Exit -eq 0 -and $r.Json.ok) "R1 模式 A 回滚成功：$($r.Json.message)"
$status = Invoke-Cli $updaterR1 @('status')
Assert ($status.Json.currentVersion -eq '0.2.0') "R1 指针回到 0.2.0"
$db = Get-DbInfo $rootR1
Assert ($db.schema -eq 2) "R1 回滚后 schema 仍为 2（数据未动）"
Assert (Test-Path (Join-Path $rootR1 'data/attachments/after-021.txt')) "R1 0.2.1 期间的数据保留"
Assert (Test-Path (Join-Path $rootR1 'app/releases/0.2.1/TimeDensityApp.exe')) "R1 0.2.1 release 仍保留"

Step "R2 模式 A 对不兼容版本必须拒绝（0.1.0 读不了 schema 2）"
$r = Invoke-Cli (Join-Path $rootR1 '回滚器.exe') @('rollback', 'program', '0.1.0')
Assert ($r.Exit -ne 0 -and !$r.Json.ok -and $r.Json.message.Contains('禁止仅回滚程序')) "R2 不兼容回滚被拒绝：$($r.Json.message)"
$status = Invoke-Cli $updaterR1 @('status')
Assert ($status.Json.currentVersion -eq '0.2.0') "R2 拒绝后指针未动"

Step "R3 模式 B 完整恢复：先建回滚前安全备份，再切程序 + 从快照恢复数据"
$rootR3 = New-TestRoot 'rollback-b'
$updaterR3 = Join-Path $rootR3 '升级器.exe'
$r = Invoke-Cli $updaterR3 @('backup', '--reason', 'r3-snapshot')
$b0 = $r.Json.backupId
Assert ($r.Json.ok) "R3 快照备份成功（$b0，schema 1）"
$r = Invoke-Cli $updaterR3 @('upgrade', $goodPkg, '--wait', '5')
Assert ($r.Exit -eq 0 -and $r.Json.ok) "R3 升级到 0.2.0"
[System.IO.File]::WriteAllText((Join-Path $rootR3 'data/attachments/after-upgrade.txt'), 'created-after-upgrade')
$db = Get-DbInfo $rootR3
Assert ($db.schema -eq 2) "R3 升级后 schema 2"
$r = Invoke-Cli (Join-Path $rootR3 '回滚器.exe') @('rollback', 'full', '0.1.0', $b0)
Assert ($r.Exit -eq 0 -and $r.Json.ok) "R3 完整恢复成功：$($r.Json.message)"
Assert ($r.Json.safetyBackupId) "R3 回滚前安全备份已建立（$($r.Json.safetyBackupId)）"
$status = Invoke-Cli $updaterR3 @('status')
Assert ($status.Json.currentVersion -eq '0.1.0') "R3 指针回到 0.1.0"
$db = Get-DbInfo $rootR3
Assert ($db.schema -eq 1) "R3 数据恢复为 schema 1"
Assert (-not (Test-Path (Join-Path $rootR3 'data/attachments/after-upgrade.txt'))) "R3 升级后新增内容不在当前数据（保留在安全备份/quarantine）"
$backups = (Invoke-Cli (Join-Path $rootR3 '回滚器.exe') @('list')).Json.backups
Assert ($backups | Where-Object { $_.backupId -eq $b0 -and $_.locked }) "R3 被恢复使用的备份已锁定"
Assert ($backups | Where-Object { $_.backupId -eq $r.Json.safetyBackupId }) "R3 安全备份存在于列表"
Start-Process -FilePath (Join-Path $rootR3 'Studio.exe')
Start-Sleep -Seconds $AppWaitSeconds
Assert ((Get-Process -Name 'TimeDensityApp' -ErrorAction SilentlyContinue) -ne $null) "R3 回滚后启动器可启动 0.1.0"
Stop-TestProcesses 'TimeDensityApp'
Start-Sleep -Seconds 2

Step "R4 备份锁定：保留策略不删除锁定备份"
$rootR4 = New-TestRoot 'lock'
$updaterR4 = Join-Path $rootR4 '升级器.exe'
$r = Invoke-Cli $updaterR4 @('backup', '--reason', 'r4-locked')
$lockedId = $r.Json.backupId
$r = Invoke-Cli (Join-Path $rootR4 '回滚器.exe') @('lock', $lockedId)
Assert ($r.Exit -eq 0 -and $r.Json.ok) "R4 锁定备份 $lockedId"
foreach ($i in 1..6) { Invoke-Cli $updaterR4 @('backup', '--reason', "r4-fill-$i") | Out-Null }
$backups = (Invoke-Cli (Join-Path $rootR4 '回滚器.exe') @('list')).Json.backups
Assert ($backups | Where-Object { $_.backupId -eq $lockedId }) "R4 锁定备份在 6 次新备份后仍存在"
Assert ($backups.Count -le 6) "R4 保留策略仍生效（<=5 未锁定 + 1 锁定）：实际 $($backups.Count)"

Step "R5 last-good：破坏当前版本后启动器阻止或按兼容性放行"
$rootR5 = New-TestRoot 'lastgood'
$updaterR5 = Join-Path $rootR5 '升级器.exe'
$r = Invoke-Cli $updaterR5 @('upgrade', $goodPkg, '--wait', '5')
Assert ($r.Exit -eq 0 -and $r.Json.ok) "R5 升级到 0.2.0（lastGood=0.1.0）"
Remove-Item -LiteralPath (Join-Path $rootR5 'app/releases/0.2.0/TimeDensityApp.exe') -Force
Start-Process -FilePath (Join-Path $rootR5 'Studio.exe')
Start-Sleep -Seconds 5
Assert ((Get-Process -Name 'TimeDensityApp' -ErrorAction SilentlyContinue) -eq $null) "R5 当前版本损坏时未启动主程序"
Stop-TestProcesses 'Studio'
Start-Sleep -Seconds 2
$p = Start-Process -FilePath (Join-Path $rootR5 'Studio.exe') -ArgumentList @('--launch', '0.1.0') -PassThru -NoNewWindow
$null = $p.WaitForExit(30000)
$r5Code = if ($p.HasExited) { $p.ExitCode } else { -1 }
Assert ($r5Code -eq 3) "R5 --launch 0.1.0 被拒绝（schema 2 不兼容），退出码 $r5Code"
Assert ((Get-Process -Name 'TimeDensityApp' -ErrorAction SilentlyContinue) -eq $null) "R5 拒绝后未启动任何主程序"
# 恢复 0.2.0 并升级到 0.2.1：lastGood=0.2.0 与 schema 2 兼容，应放行
Copy-Item -LiteralPath (Join-Path $variantDir 'TimeDensityApp.exe') -Destination (Join-Path $rootR5 'app/releases/0.2.0/TimeDensityApp.exe') -Force
$r = Invoke-Cli $updaterR5 @('upgrade', $pkg021, '--wait', '5')
Assert ($r.Exit -eq 0 -and $r.Json.ok) "R5 升级到 0.2.1（lastGood=0.2.0）"
Remove-Item -LiteralPath (Join-Path $rootR5 'app/releases/0.2.1/TimeDensityApp.exe') -Force
# 注意：不能用 Start-Process -Wait 加重定向——子应用会继承输出句柄，导致等待永不返回
$p = Start-Process -FilePath (Join-Path $rootR5 'Studio.exe') -ArgumentList @('--launch', '0.2.0') -PassThru -NoNewWindow
$null = $p.WaitForExit(30000)
$r5Code = if ($p.HasExited) { $p.ExitCode } else { -1 }
Assert ($r5Code -eq 0) "R5 --launch 0.2.0 放行（兼容 schema 2），退出码 $r5Code"
Start-Sleep -Seconds 3
Assert ((Get-Process -Name 'TimeDensityApp' -ErrorAction SilentlyContinue) -ne $null) "R5 last-good 版本实际启动"
Stop-TestProcesses 'TimeDensityApp'
Start-Sleep -Seconds 2

Write-Host "`n===== 矩阵完成：PASS $script:Pass / FAIL $script:Fail =====" -ForegroundColor Yellow
Write-Host "测试根目录：$workRoot（可保留供复查，.runtime 已忽略）"
if ($script:Fail -gt 0) { exit 1 }
