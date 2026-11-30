param([string]$Version,[string]$Packages)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if(!$Version){$Version=(Get-Content 'apps/studio/app-version.json' -Raw | ConvertFrom-Json).appVersion}
if(!$Packages){$Packages="artifacts/delivery-$Version"}
$packageRoot=(Resolve-Path -LiteralPath $Packages).Path
foreach($name in @("TimeDensity-Maintenance-v$Version.zip","TimeDensity-Studio-v$Version-update.zip")) {
  if(!(Test-Path -LiteralPath (Join-Path $packageRoot $name))){throw "缺少签名更新包：$name"}
}
$destination=Join-Path $packageRoot "时间密度Studio-$Version-更新.exe"
if(Test-Path -LiteralPath $destination){throw '更新EXE已存在，禁止覆盖旧交付。'}
& "$PSScriptRoot/dotnet.ps1" publish 'tools/maintenance/UpdateWizard/UpdateWizard.csproj' -c Release -r win-x64 --self-contained true '-p:PublishSingleFile=true' '-p:IncludeNativeLibrariesForSelfExtract=true' '-p:PublishTrimmed=false' "-p:Version=$Version" "-p:WizardPackages=$packageRoot" -o 'artifacts/maintenance/UpdateWizard'
if($LASTEXITCODE -ne 0){throw '更新向导构建失败'}
Copy-Item -LiteralPath 'artifacts/maintenance/UpdateWizard/时间密度更新.exe' -Destination $destination
Get-FileHash -LiteralPath $destination -Algorithm SHA256
