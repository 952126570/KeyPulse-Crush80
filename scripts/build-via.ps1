Push-Location (Join-Path $PSScriptRoot '..')
try {
  npm.cmd run build
  if ($LASTEXITCODE) { throw 'KeyPulse build failed' }
} finally { Pop-Location }
