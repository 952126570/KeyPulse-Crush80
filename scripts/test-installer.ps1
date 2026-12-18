param([Parameter(Mandatory)][string]$Folder,[Parameter(Mandatory)][guid]$Id,[Parameter(Mandatory)][string]$Version)
$ErrorActionPreference='Stop'
$Folder = (Resolve-Path -LiteralPath $Folder).Path
if ((Split-Path $Folder) -ne (Resolve-Path -LiteralPath '.\out').Path -or (Split-Path $Folder -Leaf) -notmatch '^安装验证-[a-zA-Z0-9]+$') { throw 'Invalid test root' }
$root=Join-Path $Folder 'KeyPulse'
$app=Join-Path $root 'app'
$exe=Join-Path $app 'KeyPulse.exe'
$setup=Join-Path $Folder "KeyPulse-$Version-x64-Setup.exe"
$older=Join-Path $Folder 'KeyPulse-0.0.1-x64-Setup.exe'
$reg="HKCU:\Software\KeyPulseTest-$Id"
$arp="$reg\Uninstall"
$run="$reg\Run"
$menu=Join-Path $Folder 'Menu.lnk'
function Invoke-KeyPulseSetup([string]$Program,[int]$Expected=0) {
  $process=Start-Process -FilePath $Program -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne $Expected) {throw "Expected $Expected, got $($process.ExitCode) from $Program"}
}
function Get-KeyPulseDigest([string]$Path) {
  $sha=[System.Security.Cryptography.SHA256]::Create()
  $stream=[System.IO.File]::OpenRead($Path)
  try { [System.BitConverter]::ToString($sha.ComputeHash($stream)) }
  finally { $stream.Dispose(); $sha.Dispose() }
}
function Assert-KeyPulseInstall([string]$Expected) {
  $captured=Join-Path $Folder "KeyPulse-$Expected-Uninstall.exe"
  if ((Get-KeyPulseDigest (Join-Path $app 'Uninstall.exe')) -ne (Get-KeyPulseDigest $captured)) {throw 'Embedded uninstaller differs from build output'}
  if ((Get-ItemProperty -LiteralPath $arp).DisplayVersion -ne $Expected) { throw 'Registration mismatch' }
  if ((Get-ItemProperty -LiteralPath $arp).UninstallString -ne "`"$app\Uninstall.exe`"") { throw 'Incorrect uninstall path' }
  if ((New-Object -ComObject WScript.Shell).CreateShortcut($menu).TargetPath -ne $exe) {throw 'Broken shortcut'}
  $payload=(Resolve-Path -LiteralPath "out\KeyPulse-$Version").Path
  foreach ($file in Get-ChildItem -LiteralPath $payload -Recurse -File) {
    $target=Join-Path $app $file.FullName.Substring($payload.Length + 1)
    if ((Get-KeyPulseDigest $target) -ne (Get-KeyPulseDigest $file.FullName)) {throw "Payload mismatch in $target"}
  }
}
if (Test-Path -LiteralPath $reg) {throw 'Test key already exists'}
try {
  $lock=[System.Threading.Mutex]::new($false,"KeyPulseTest-$Id")
  try { Invoke-KeyPulseSetup $setup 11 } finally { $lock.Dispose() }
  if (Test-Path -LiteralPath $app) {throw 'Running app overwritten'}
  $desktop=Join-Path $Folder 'Desktop.lnk'
  New-Item -ItemType File -Path (Join-Path $Folder 'create-desktop') | Out-Null
  Invoke-KeyPulseSetup $older
  if ((New-Object -ComObject WScript.Shell).CreateShortcut($desktop).TargetPath -ne $exe) {throw 'Desktop link broken'}
  Assert-KeyPulseInstall '0.0.1'
  Write-Output 'PASS running-instance guard and clean installation'
  $flag=Join-Path $Folder 'fail-swap'
  New-Item -ItemType File -Path $flag | Out-Null
  Invoke-KeyPulseSetup $setup 15
  Assert-KeyPulseInstall '0.0.1'
  Remove-Item -LiteralPath $flag
  Write-Output 'PASS failed swap keeps former install'
  $flag=Join-Path $Folder 'fail-registration'
  New-Item -ItemType File -Path $flag | Out-Null
  Invoke-KeyPulseSetup $setup 15
  Assert-KeyPulseInstall '0.0.1'
  Remove-Item -LiteralPath $flag
  Write-Output 'PASS failed registration restores former version'
  Rename-Item -LiteralPath $app -NewName 'previous'
  Invoke-KeyPulseSetup $setup
  Assert-KeyPulseInstall $Version
  Invoke-KeyPulseSetup $older 14
  Assert-KeyPulseInstall $Version
  Write-Output 'PASS interruption recovery, upgrade and downgrade guard'
  New-Item -Path $run -Force | Out-Null
  $command="`"$exe`" --tray"
  New-ItemProperty -LiteralPath $run -Name 'KeyPulseDesktop' -Value $command | Out-Null
  Invoke-KeyPulseSetup $setup
  Assert-KeyPulseInstall $Version
  if ((Get-ItemProperty -LiteralPath $run).KeyPulseDesktop -ne $command) {throw 'Startup setting changed'}
  Set-Content -LiteralPath $desktop -Value 'unrelated shortcut'
  (Get-Item -LiteralPath $desktop).LastWriteTime = (Get-Date).AddDays(-1)
  Invoke-KeyPulseSetup $setup
  $data=Join-Path $app 'keep.txt'
  Set-Content -LiteralPath $data -Value 'keep'
  Invoke-KeyPulseSetup (Join-Path $app 'Uninstall.exe')
  if ((Test-Path -LiteralPath $arp) -or (Test-Path -LiteralPath $menu) -or (Test-Path -LiteralPath $exe) -or (Get-ItemProperty -LiteralPath $run).KeyPulseDesktop -or (Get-Content -LiteralPath $data) -ne 'keep') {throw 'Uninstall did not preserve the expected files'}
  $residual = @(Get-ChildItem -LiteralPath $app -Force -Recurse | Where-Object { $_.FullName -ne $data })
  if ($residual.Count) {throw "Unexpected uninstall residue: $($residual.FullName -join ', ')"}
  if ((Get-Content -LiteralPath $desktop) -ne 'unrelated shortcut') {throw 'Modified desktop shortcut not preserved'}
  Invoke-KeyPulseSetup $setup 12
  if ((Get-Content -LiteralPath $data) -ne 'keep') {throw 'Unknown file overwritten'}
  Write-Output 'PASS repair, uninstall, autostart cleanup and unrelated file preservation'
} finally {
  if (Test-Path -LiteralPath $reg) {Remove-Item -LiteralPath $reg -Recurse -Force}
}
