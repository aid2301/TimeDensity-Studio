# 生成签名更新包：release-manifest.json（真实逐文件 SHA-256）+ release-manifest.sig + payload/ + CHANGELOG.md。
# 私钥位于 Git 之外（%LOCALAPPDATA%/TimeDensityOpenSourceBuild/keys/）；若私钥与内置公钥不匹配（调试密钥），拒绝签发。
param(
  [Parameter(Mandatory)][string]$Version,
  [string]$Source = 'artifacts/electron/win-unpacked',
  [string]$Output,
  [string]$PrivateKey,
  [string]$UpdaterMinVersion = '1.0.3',
  [switch]$AllowVersionMismatch
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if (!$PrivateKey) { $PrivateKey = Join-Path $env:LOCALAPPDATA 'TimeDensityOpenSourceBuild/keys/timedensity-update-private.pem' }
if (!$Output) { $Output = "artifacts/TimeDensity-Studio-v$Version-update.zip" }
if (!(Test-Path $PrivateKey)) { throw "找不到签名私钥：$PrivateKey`n先运行 pwsh ./scripts/new-signing-key.ps1 生成（私钥不得进入 Git）。" }
if (!(Test-Path $Source)) { throw "找不到载荷目录：$Source（先完整构建 Electron unpacked）。" }
$versionInfo = Get-Content 'apps/studio/app-version.json' -Raw | ConvertFrom-Json
# AllowVersionMismatch 仅用于测试变体包（载荷内版本被有意改写，见 tests/fixtures/make-release-variant.mjs）；正式构建必须一致。
if ($versionInfo.appVersion -ne $Version -and !$AllowVersionMismatch) { throw "app-version.json 版本为 $($versionInfo.appVersion)，与 -Version $Version 不一致" }
$sourceRoot = [IO.Path]::GetFullPath($Source)
$rsa = [System.Security.Cryptography.RSA]::Create()
$rsa.ImportFromPem([System.IO.File]::ReadAllText($PrivateKey))
$derivedPublic = -join [System.Security.Cryptography.PemEncoding]::Write('PUBLIC KEY', $rsa.ExportSubjectPublicKeyInfo())
$embeddedPublic = [System.IO.File]::ReadAllText('tools/maintenance/Maintenance.Core/UpdatePublicKey.pem').Trim()
if ($derivedPublic.Trim() -ne $embeddedPublic) { throw '私钥与内置公钥不匹配（可能是调试密钥），发布构建拒绝签发。' }
$files = Get-ChildItem -LiteralPath $sourceRoot -Recurse -File | ForEach-Object {
  $relative = $_.FullName.Substring($sourceRoot.Length).TrimStart('\', '/').Replace('\', '/')
  [ordered]@{ path = "payload/$relative"; sha256 = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
}
$manifest = [ordered]@{
  productId = 'timedensity-studio'
  appVersion = $Version
  schemaTarget = $versionInfo.schemaTarget
  schemaSourceMin = $versionInfo.schemaReadMin
  schemaReadMin = $versionInfo.schemaReadMin
  schemaReadMax = $versionInfo.schemaReadMax
  schemaWriteMin = $versionInfo.schemaWriteMin
  schemaWriteMax = $versionInfo.schemaWriteMax
  updaterMinVersion = $UpdaterMinVersion
  platform = 'win-x64'
  files = @($files)
}
$manifestJson = $manifest | ConvertTo-Json -Depth 5
$manifestBytes = [System.Text.UTF8Encoding]::new($false).GetBytes($manifestJson)
$signature = [Convert]::ToBase64String($rsa.SignData($manifestBytes, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1))
$rsa.Dispose()
if (Test-Path $Output) { Remove-Item $Output -Force }
New-Item -ItemType Directory -Path (Split-Path $Output) -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($Output, 'Create')
try {
  function Add-ZipEntry([string]$EntryName, [byte[]]$Content) {
    $entry = $zip.CreateEntry($EntryName)
    $stream = $entry.Open()
    $stream.Write($Content, 0, $Content.Length)
    $stream.Close()
  }
  Add-ZipEntry 'release-manifest.json' $manifestBytes
  Add-ZipEntry 'release-manifest.sig' ([System.Text.Encoding]::ASCII.GetBytes($signature))
  $changelog = [System.IO.File]::ReadAllBytes('CHANGELOG.md')
  Add-ZipEntry 'CHANGELOG.md' $changelog
  foreach ($file in Get-ChildItem -LiteralPath $sourceRoot -Recurse -File) {
    $relative = $file.FullName.Substring($sourceRoot.Length).TrimStart('\', '/').Replace('\', '/')
    Add-ZipEntry "payload/$relative" ([System.IO.File]::ReadAllBytes($file.FullName))
  }
} finally { $zip.Dispose() }
$hash = (Get-FileHash $Output -Algorithm SHA256).Hash
Write-Output "更新包：$Output"
Write-Output "SHA-256：$hash"
Write-Output "文件数：$($files.Count)；schema $($versionInfo.schemaReadMin)→$($versionInfo.schemaTarget)"
