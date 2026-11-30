param([switch]$SkipElectron)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
function CheckExit { if ($LASTEXITCODE -ne 0) { throw "构建失败，退出码 $LASTEXITCODE" } }
$versionInfo = Get-Content 'apps/studio/app-version.json' -Raw | ConvertFrom-Json
$appVersion = $versionInfo.appVersion
$stage = $versionInfo.stage
if (!$SkipElectron) { npm run typecheck; CheckExit; npm run build; CheckExit; npm run pack:electron; CheckExit }
# 每次生成全新目录，绝不重用可能已有用户数据的输出。
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$destination = Join-Path (Get-Location) "artifacts/$stage-$appVersion-$stamp"
$artifactsRoot = [IO.Path]::GetFullPath((Join-Path (Get-Location) 'artifacts')) + [IO.Path]::DirectorySeparatorChar
if (![IO.Path]::GetFullPath($destination).StartsWith($artifactsRoot, [StringComparison]::OrdinalIgnoreCase)) { throw '输出路径越界' }
New-Item -ItemType Directory -Path "$destination/app/releases/$appVersion" -Force | Out-Null
Copy-Item -LiteralPath 'artifacts/electron/win-unpacked' -Destination "$destination/app/releases/$appVersion/payload" -Recurse
Get-ChildItem -LiteralPath "$destination/app/releases/$appVersion/payload" -Force | Move-Item -Destination "$destination/app/releases/$appVersion"
Remove-Item -LiteralPath "$destination/app/releases/$appVersion/payload"
foreach ($project in @('Launcher','Updater','Rollback')) {
  & "$PSScriptRoot/dotnet.ps1" publish "tools/maintenance/$project/$project.csproj" -c Release -r win-x64 --self-contained true '-p:PublishSingleFile=true' '-p:IncludeNativeLibrariesForSelfExtract=true' '-p:PublishTrimmed=false' "-p:Version=$appVersion" -o "artifacts/maintenance/$project"; CheckExit
  $name = @{Launcher='Studio';Updater='升级器';Rollback='回滚器'}[$project]
  Copy-Item -LiteralPath "artifacts/maintenance/$project/$name.exe" -Destination "$destination/$name.exe"
}
& "$PSScriptRoot/dotnet.ps1" publish 'tools/maintenance/MaintenanceInstaller/MaintenanceInstaller.csproj' -c Release -r win-x64 --self-contained true '-p:PublishSingleFile=true' '-p:IncludeNativeLibrariesForSelfExtract=true' '-p:PublishTrimmed=false' "-p:Version=$appVersion" -o 'artifacts/maintenance/MaintenanceInstaller'; CheckExit
New-Item -ItemType Directory -Path "$destination/app/maintenance/$appVersion" -Force | Out-Null
Copy-Item -LiteralPath 'artifacts/maintenance/MaintenanceInstaller/InstallMaintenance.exe' -Destination "$destination/app/maintenance/$appVersion/InstallMaintenance.exe"
New-Item -ItemType Directory -Path "$destination/state" | Out-Null
"{`"currentVersion`":`"$appVersion`",`"lastGoodVersion`":null,`"transactionState`":`"idle`"}" | Set-Content -LiteralPath "$destination/state/current.json" -Encoding utf8NoBOM
"{`"version`":`"$appVersion`"}" | Set-Content -LiteralPath "$destination/state/maintenance-version.json" -Encoding utf8NoBOM
"$stage $appVersion 验证包（schema $($versionInfo.schemaTarget)）。未完成功能以 README 与交接记录为准；请勿存放正式业务数据。" | Set-Content "$destination/说明.txt" -Encoding utf8
node scripts/audit-package.mjs "$destination"; CheckExit
$zip = "$destination.zip"
Compress-Archive -Path "$destination/*" -DestinationPath $zip
Write-Output "验证目录：$destination"
Write-Output "验证 ZIP：$zip"
