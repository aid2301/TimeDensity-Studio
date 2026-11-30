param([string]$Exe,[Parameter(Mandatory)][string]$Baseline,[string]$ExpectedVersion)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if(!$ExpectedVersion){$ExpectedVersion=(Get-Content 'apps/studio/app-version.json' -Raw | ConvertFrom-Json).appVersion}
if(!$Exe){$Exe="artifacts/delivery-$ExpectedVersion/时间密度Studio-$ExpectedVersion-更新.exe"}
$exePath=(Resolve-Path -LiteralPath $Exe).Path
if(Test-Path -LiteralPath (Join-Path $Baseline 'data')){throw '只能使用无用户数据的基线构建目录'}
$work=Join-Path (Get-Location) ('.runtime/tests/wizard-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$root=Join-Path $work '旧软件 空格目录'
Copy-Item -LiteralPath $Baseline -Destination $root -Recurse
function Run([string]$file,[string[]]$arguments){
  $info=[Diagnostics.ProcessStartInfo]::new($file);$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
  foreach($argument in $arguments){$info.ArgumentList.Add($argument)}
  $process=[Diagnostics.Process]::Start($info);$stdout=$process.StandardOutput.ReadToEndAsync();$stderr=$process.StandardError.ReadToEndAsync()
  if(!$process.WaitForExit(240000)){throw '后台测试超时'}
  return @{Code=$process.ExitCode;Out=$stdout.Result;Err=$stderr.Result}
}
$script:passed=0
function Assert($condition,[string]$message){if(!$condition){throw "FAIL: $message"};$script:passed++;Write-Output "PASS: $message"}
$baselineVersion=(Get-Content -LiteralPath (Join-Path $root 'state/current.json') -Raw | ConvertFrom-Json).currentVersion
Assert ((Run (Join-Path $root "app/releases/$baselineVersion/TimeDensityApp.exe") @('--self-check')).Code -eq 0) '旧应用无窗口初始化'
$seed=Run 'node' @('tests/fixtures/headless-state.mjs',$root,'seed');Assert ($seed.Code -eq 0) '建立隔离合成文章和附件'
$env:TIMEDENSITY_WIZARD_RESULT=Join-Path $work 'result.json'
try {
  Assert ((Run $exePath @('--verify')).Code -eq 0) '单EXE内置的两种更新包签名与全部文件校验通过'
  Assert ((Run $exePath @('--apply',$work,'--confirm')).Code -ne 0) '拒绝非软件目录'
  Assert ((Run $exePath @('--apply',$root)).Code -ne 0) '后台更新缺少确认时拒绝执行'
  $updated=Run $exePath @('--apply',$root,'--confirm')
  if($updated.Code -ne 0){Get-Content -LiteralPath $env:TIMEDENSITY_WIZARD_RESULT;throw '向导更新失败'}
  Assert ($updated.Code -eq 0) '单EXE串联真实维护工具和应用更新'
  Assert ((Get-Content -LiteralPath (Join-Path $root 'state/current.json') -Raw | ConvertFrom-Json).currentVersion -eq $ExpectedVersion) "应用指针切换至$ExpectedVersion"
  Assert ((Get-Content -LiteralPath (Join-Path $root 'state/maintenance-version.json') -Raw | ConvertFrom-Json).version -eq $ExpectedVersion) "维护工具切换至$ExpectedVersion"
  $state=(Run 'node' @('tests/fixtures/headless-state.mjs',$root)).Out | ConvertFrom-Json
  Assert ($state.articleCount -eq 1 -and $state.integrity -eq 'ok') '文章保留且数据库完整'
  Assert ((Get-Content -LiteralPath (Join-Path $root 'data/attachments/a.txt') -Raw) -eq 'fixture:a.txt') '附件保留'
  Assert (@(Get-ChildItem -LiteralPath (Join-Path $root 'backups') -Filter '*.zip').Count -ge 2) '维护与应用更新各自创建安全备份'
  Assert ((Run $exePath @('--apply',$root,'--confirm')).Code -eq 0) '重复运行同版本更新安全跳过'
  @{ok=$true;passed=$script:passed;workRoot=$work;desktopWindowsOpened=$false} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $work 'report.json')
} finally {Remove-Item Env:TIMEDENSITY_WIZARD_RESULT}
