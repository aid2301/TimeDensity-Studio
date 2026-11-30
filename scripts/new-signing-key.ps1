# 生成更新包签名密钥对（RSA-2048 / SHA-256 / PKCS#1 v1.5）。
# 私钥只写入 Git 之外的构建机目录；公钥写入 Maintenance.Core 作为本地内置资源。
# 用法：pwsh ./scripts/new-signing-key.ps1 [-Force]
param([switch]$Force)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$privatePath = Join-Path $env:LOCALAPPDATA 'TimeDensityOpenSourceBuild/keys/timedensity-update-private.pem'
$publicPath = 'tools/maintenance/Maintenance.Core/UpdatePublicKey.pem'
if ((Test-Path $privatePath) -and !$Force) { throw "私钥已存在：$privatePath`n如确认要轮换密钥（旧更新包将全部失效），请加 -Force 重新生成。" }
$rsa = [System.Security.Cryptography.RSA]::Create(2048)
$privatePem = -join [System.Security.Cryptography.PemEncoding]::Write('PRIVATE KEY', $rsa.ExportPkcs8PrivateKey())
$publicPem = -join [System.Security.Cryptography.PemEncoding]::Write('PUBLIC KEY', $rsa.ExportSubjectPublicKeyInfo())
New-Item -ItemType Directory -Path (Split-Path $privatePath) -Force | Out-Null
[System.IO.File]::WriteAllText($privatePath, $privatePem)
[System.IO.File]::WriteAllText($publicPath, $publicPem)
Write-Output "私钥（勿入 Git）：$privatePath"
Write-Output "公钥（本地构建时内置）：$publicPath"
Write-Output "下一步：重新构建维护工具使新公钥生效，再用 scripts/build-update.ps1 签发更新包。"
