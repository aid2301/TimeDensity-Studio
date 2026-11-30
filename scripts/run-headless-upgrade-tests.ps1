param(
  [Parameter(Mandatory)][string]$ReleaseRoot,
  [Parameter(Mandatory)][string]$BaselineRoot,
  [string]$AppPackage='artifacts/delivery-1.0.3/TimeDensity-Studio-v1.0.3-update.zip',
  [string]$ToolsPackage='artifacts/delivery-1.0.3/TimeDensity-Maintenance-v1.0.3.zip',
  [string]$FixtureCache
)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$ReleaseRoot=(Resolve-Path -LiteralPath $ReleaseRoot).Path
$BaselineRoot=(Resolve-Path -LiteralPath $BaselineRoot).Path
if(Test-Path -LiteralPath (Join-Path $BaselineRoot 'data')){throw '基线必须是无用户数据的干净构建目录'}
$work=Join-Path (Get-Location) ('.runtime/tests/headless-matrix-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$root=Join-Path $work '便携 目录';Copy-Item -LiteralPath $BaselineRoot -Destination $root -Recurse
$script:pass=0
function Assert($condition,[string]$message){if(!$condition){throw "FAIL: $message"};$script:pass++;Write-Output "PASS: $message"}
function Invoke-HeadlessProcess([string]$exe,[string[]]$arguments,[bool]$expectOk=$true){
 $info=[Diagnostics.ProcessStartInfo]::new($exe);$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true;$info.StandardOutputEncoding=[Text.Encoding]::UTF8;$info.StandardErrorEncoding=[Text.Encoding]::UTF8
 foreach($argument in $arguments){$info.ArgumentList.Add($argument)}
 $process=[Diagnostics.Process]::Start($info);$stdout=$process.StandardOutput.ReadToEndAsync();$stderr=$process.StandardError.ReadToEndAsync()
 if(!$process.WaitForExit(180000)){try{$process.Kill($true)}catch{};throw '测试子进程超时（仅结束该子进程）'}
 $json=$null;try{$json=$stdout.Result.Trim() | ConvertFrom-Json}catch{}
 if($expectOk -and $process.ExitCode -ne 0){throw ('后台命令失败：'+$stdout.Result+$stderr.Result)}
 return @{Code=$process.ExitCode;Json=$json;Out=$stdout.Result;Err=$stderr.Result}
}
function State {return (Invoke-HeadlessProcess 'node' @('tests/fixtures/headless-state.mjs',$root)).Json}
$bootstrap=Join-Path $ReleaseRoot 'app/maintenance/1.0.3/InstallMaintenance.exe'
Assert ((Invoke-HeadlessProcess (Join-Path $root 'app/releases/1.0.2/TimeDensityApp.exe') @('--self-check')).Json.ok) '旧版无窗口首次初始化'
$seed=Invoke-HeadlessProcess 'node' @('tests/fixtures/headless-state.mjs',$root,'seed');Assert ($seed.Json.articleCount -eq 1) '隔离库合成稿与附件建立'
$initial=State
$tools=Invoke-HeadlessProcess $bootstrap @('apply','--root',$root,'--package',(Resolve-Path $ToolsPackage).Path,'--confirm')
Assert ($tools.Json.ok -and $tools.Json.backupId) '真实独立安装器更新旧版根目录工具并备份'
foreach($name in @('Studio.exe','升级器.exe','回滚器.exe')){Assert ((Get-FileHash -LiteralPath (Join-Path $root $name)).Hash -eq (Get-FileHash -LiteralPath (Join-Path $ReleaseRoot $name)).Hash) "根目录 $name 更新后的哈希"}
$updater=Join-Path $root '升级器.exe';$rollback=Join-Path $root '回滚器.exe'
$noPackage=Invoke-HeadlessProcess $updater @('upgrade');Assert ($noPackage.Json.Ok -and $noPackage.Json.BackupId) '没有更新包也先备份'
$upgrade=Invoke-HeadlessProcess $updater @('upgrade',(Resolve-Path $AppPackage).Path,'--wait','1')
Assert $upgrade.Json.Ok '真实签名 Electron 更新 1.0.2→1.0.3'
Assert ((Get-Content (Join-Path $root 'state/current.json') -Raw | ConvertFrom-Json).currentVersion -eq '1.0.3') '版本指针切换'
Assert ((State).articleCount -eq $initial.articleCount) '升级后合成稿未丢'
$program=Invoke-HeadlessProcess $rollback @('rollback','program','1.0.2');Assert $program.Json.Ok 'schema 兼容时只回退程序'
Assert ((State).articleCount -eq $initial.articleCount) '程序回滚不改数据'
$program=Invoke-HeadlessProcess $rollback @('rollback','program','1.0.3');Assert $program.Json.Ok '可再次切回已安装兼容程序'
$added=Invoke-HeadlessProcess 'node' @('tests/fixtures/headless-state.mjs',$root,'add');Assert ($added.Json.articleCount -eq 2) '升级后新增稿件'
$full=Invoke-HeadlessProcess $rollback @('rollback','full','1.0.2',$tools.Json.backupId)
Assert ($full.Json.Ok -and $full.Json.SafetyBackupId) '完整恢复前创建当前数据安全备份'
Assert ((State).articleCount -eq 1) '完整恢复工作数据回到快照'
$list=Invoke-HeadlessProcess $rollback @('list');Assert (($list.Json.backups | Where-Object backupId -eq $full.Json.SafetyBackupId).verified) '含新增稿件的安全备份校验通过'
# Real signed multi-step migration fixtures. Never alter a release outside the isolated work root.
$source=Join-Path $ReleaseRoot 'app/releases/1.0.3'
$privateKey=Join-Path $env:LOCALAPPDATA 'TimeDensityBuild/keys/timedensity-update-private.pem'
function FixturePackage([string]$mode){
 if($FixtureCache){$cached=Join-Path $FixtureCache "$mode.zip";if(!(Test-Path -LiteralPath $cached)){throw '测试迁移包缓存缺失'};return (Resolve-Path -LiteralPath $cached).Path}
 $payload=Join-Path $work "payload-$mode";$result=Invoke-HeadlessProcess 'node' @('tests/fixtures/upgrade-variant.mjs',$source,$payload,$mode)
 $files=@(Get-ChildItem -LiteralPath $payload -Recurse -File | ForEach-Object {@{path='payload/'+[IO.Path]::GetRelativePath($payload,$_.FullName).Replace('\','/');sha256=(Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant()}})
 $manifest=@{productId='timedensity-studio';appVersion='1.0.4';schemaTarget=4;schemaSourceMin=2;schemaReadMin=4;schemaReadMax=4;schemaWriteMin=4;schemaWriteMax=4;updaterMinVersion='1.0.3';platform='win-x64';files=$files}
 $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($manifest | ConvertTo-Json -Depth 6));$rsa=[Security.Cryptography.RSA]::Create();$rsa.ImportFromPem([IO.File]::ReadAllText($privateKey));$signature=[Text.Encoding]::ASCII.GetBytes([Convert]::ToBase64String($rsa.SignData($bytes,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)));$rsa.Dispose()
 $package=Join-Path $work "$mode.zip";$zip=[IO.Compression.ZipFile]::Open($package,'Create')
 try{foreach($pair in @(@('release-manifest.json',$bytes),@('release-manifest.sig',$signature))){$stream=$zip.CreateEntry($pair[0]).Open();$stream.Write($pair[1],0,$pair[1].Length);$stream.Dispose()};foreach($file in Get-ChildItem -LiteralPath $payload -Recurse -File){[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file.FullName,'payload/'+[IO.Path]::GetRelativePath($payload,$file.FullName).Replace('\','/'),[IO.Compression.CompressionLevel]::Optimal)|Out-Null}}finally{$zip.Dispose()};return $package
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$failurePackage=FixturePackage 'failure'
$failed=Invoke-HeadlessProcess $updater @('upgrade',$failurePackage,'--wait','1') $false
Assert ($failed.Code -ne 0 -and !$failed.Json.Ok) '第二步迁移失败时真实升级返回失败'
Assert (($failed.Json.Log -join ' ') -match 'THIS.*syntax|syntax.*THIS') '确认故障发生在已进入第四级 SQL 迁移之后'
$afterFailure=State;Assert ($afterFailure.schema -eq 2 -and $afterFailure.articleCount -eq 1 -and $afterFailure.integrity -eq 'ok') '部分迁移已提交后恢复原 schema/稿件/完整性'
Assert ((Get-Content (Join-Path $root 'state/current.json') -Raw | ConvertFrom-Json).currentVersion -eq '1.0.2') '失败迁移指针恢复旧版'
$successPackage=FixturePackage 'success';$successful=Invoke-HeadlessProcess $updater @('upgrade',$successPackage,'--wait','1')
Assert $successful.Json.Ok '真实 schema 2→3→4 连续迁移成功'
Assert ((State).schema -eq 4) '实际 schema 已推进到 4'
$blocked=Invoke-HeadlessProcess $rollback @('rollback','program','1.0.2') $false;Assert ($blocked.Code -ne 0) '不兼容 schema 禁止仅回退程序'
$reverted=Invoke-HeadlessProcess $rollback @('rollback','full','1.0.2',$tools.Json.backupId)
Assert ($reverted.Json.Ok -and (State).schema -eq 2) '不兼容时完整恢复回 schema 2'
Assert ((Get-Content (Join-Path $root 'data/attachments/a.txt') -Raw) -eq 'fixture:a.txt') '依赖附件完整'
$summary=@{ok=$true;passed=$script:pass;workRoot=$work;desktopWindowsOpened=$false;platform='Windows 11 x64';notCovered=@('Windows 10','clean machine','physical power loss','actual disk exhaustion')}
$summary | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $work 'report.json') -Encoding utf8NoBOM
$summary | ConvertTo-Json -Depth 4
