$ErrorActionPreference = 'Stop'
$localSdk = Join-Path $env:LOCALAPPDATA 'TimeDensityBuild/dotnet/dotnet.exe'
if (Test-Path -LiteralPath $localSdk) { & $localSdk @args } else { & dotnet @args }
exit $LASTEXITCODE
