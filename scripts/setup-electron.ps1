$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
node node_modules/electron/install.js
if ($LASTEXITCODE -ne 0) {
  $version=(Get-Content node_modules/electron/package.json -Raw | ConvertFrom-Json).version
  $filename="electron-v$version-win32-x64.zip"
  New-Item -ItemType Directory -Path '.runtime/downloads' -Force | Out-Null
  $zip=Join-Path '.runtime/downloads' $filename
  Invoke-WebRequest "https://github.com/electron/electron/releases/download/v$version/$filename" -OutFile $zip
  $expected=(Get-Content node_modules/electron/checksums.json -Raw | ConvertFrom-Json).$filename
  if (!$expected -or (Get-FileHash $zip -Algorithm SHA256).Hash -ne $expected) { throw 'Electron SHA-256 校验失败，禁止解压' }
  Expand-Archive -LiteralPath $zip -DestinationPath node_modules/electron/dist -Force
  [IO.File]::WriteAllText((Join-Path (Get-Location) 'node_modules/electron/path.txt'),'electron.exe')
}
npx electron-rebuild -f -w better-sqlite3
if ($LASTEXITCODE -ne 0) { throw 'Electron SQLite ABI 重建失败' }
