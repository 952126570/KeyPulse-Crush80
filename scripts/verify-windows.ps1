param(
    [Parameter(Mandatory)][string]$Version,
    [ValidateSet('app','all')][string]$Scope='all',
    [ValidatePattern('^[a-fA-F0-9]{40}$')][string]$ExpectedPublisher,
    [switch]$RequireSigned
)
$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid release version' }
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
$publisher = $ExpectedPublisher
$files = @("out/KeyPulse-$Version/KeyPulse.exe")
if ($Scope -eq 'all') { $files += @("out/KeyPulse-$Version-x64-Setup.exe", "out/KeyPulse-$Version-Uninstall.exe") }
$unsigned = $false
foreach ($file in $files) {
    $item = Get-Item -LiteralPath $file
    if ($item.VersionInfo.ProductVersion -ne $Version) { throw "Unexpected product version in $file" }
    $signature = Get-AuthenticodeSignature -LiteralPath $item.FullName
    Write-Output "$file  $Version  Authenticode $($signature.Status)"
    if ($signature.Status -eq 'NotSigned' -and !$RequireSigned -and !$publisher) { $unsigned = $true; continue }
    if ($signature.Status -ne 'Valid' -or !$signature.SignerCertificate) {throw "Missing or invalid signature on $file"}
    if ($unsigned -or ($publisher -and $publisher -ne $signature.SignerCertificate.Thumbprint)) {throw 'Mismatched signing certificates'}
    if (!$signature.TimeStamperCertificate) {throw "Missing timestamp on $file"}
    $publisher = $signature.SignerCertificate.Thumbprint
}
if ($publisher -and !$ExpectedPublisher -and !$RequireSigned) { throw 'Unexpected signed binary in local build' }
