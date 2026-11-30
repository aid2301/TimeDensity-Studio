param(
  [Parameter(Mandatory)][string]$Version,
  [string]$Output,
  [string]$PrivateKey,
  [string]$MinimumInstallerVersion='1.0.3'
)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if ($Version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw '版本号非法' }
if (!$Output) {$Output="artifacts/TimeDensity-Maintenance-v$Version.zip"}
if (Test-Path -LiteralPath $Output) {throw '维护包已存在，请使用新的版本/输出名，禁止覆盖旧包'}
if (!$PrivateKey) {$PrivateKey=Join-Path $env:LOCALAPPDATA 'TimeDensityOpenSourceBuild/keys/timedensity-update-private.pem'}
$rsa=[Security.Cryptography.RSA]::Create();$rsa.ImportFromPem([IO.File]::ReadAllText($PrivateKey))
$public=-join [Security.Cryptography.PemEncoding]::Write('PUBLIC KEY',$rsa.ExportSubjectPublicKeyInfo())
if($public.Trim() -ne [IO.File]::ReadAllText('tools/maintenance/Maintenance.Core/UpdatePublicKey.pem').Trim()){throw '私钥不匹配内置公钥，拒绝签发'}
$files=@();$sources=@{}
foreach($pair in @(@('Launcher','Studio.exe'),@('Updater','升级器.exe'),@('Rollback','回滚器.exe'))) {
  $source=(Resolve-Path "artifacts/maintenance/$($pair[0])/$($pair[1])").Path
  $actual=[Diagnostics.FileVersionInfo]::GetVersionInfo($source).ProductVersion.Split('+')[0]
  if($actual -ne $Version){throw "维护 EXE 版本 $actual 与目标 $Version 不一致，请完整构建"}
  $sources[$pair[1]]=$source
  $files+=@{path=$pair[1];sha256=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()}
}
$manifest=@{productId='timedensity-studio-maintenance';version=$Version;minimumInstallerVersion=$MinimumInstallerVersion;files=$files}
$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($manifest | ConvertTo-Json -Depth 6))
$signature=[Convert]::ToBase64String($rsa.SignData($bytes,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1));$rsa.Dispose()
New-Item -ItemType Directory -Path (Split-Path $Output) -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::Open($Output,'Create')
try {
  $entry=$zip.CreateEntry('maintenance-manifest.json');$stream=$entry.Open();$stream.Write($bytes,0,$bytes.Length);$stream.Dispose()
  $entry=$zip.CreateEntry('maintenance-manifest.sig');$stream=$entry.Open();$sigBytes=[Text.Encoding]::ASCII.GetBytes($signature);$stream.Write($sigBytes,0,$sigBytes.Length);$stream.Dispose()
  foreach($name in $sources.Keys){[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$sources[$name],"tools/$name",[IO.Compression.CompressionLevel]::Optimal) | Out-Null}
}finally{$zip.Dispose()}
Write-Output "维护包：$Output"
Write-Output ((Get-FileHash -LiteralPath $Output -Algorithm SHA256).Hash)
