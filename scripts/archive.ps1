# Validate ZIP members in memory. Do not extract untrusted names to disk.
param([Parameter(Mandatory)][string]$Directory,[switch]$CreatePortable)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$plan = [Console]::In.ReadToEnd() | ConvertFrom-Json
function Test-KeyPulseZip($name, $files, [bool]$source) {
    $expected = [Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
    $dirs = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($file in $files) {
        $expected.Add($file.name, $file)
        $dir = $file.name
        while ($dir.Contains('/')) {
            $dir = $dir.Substring(0, $dir.LastIndexOf('/'))
            [void]$dirs.Add($dir + '/')
        }
    }
    $zip = [IO.Compression.ZipFile]::OpenRead((Join-Path $Directory $name))
    try {
        foreach ($entry in $zip.Entries) {
            $key = $entry.FullName
            if ($entry.Length -eq 0 -and $dirs.Remove($key)) {continue}
            if (!$expected.ContainsKey($key)) {throw "Unexpected or duplicate ZIP entry $key"}
            $file = $expected[$key]
            if ($entry.Length -ne $file.size) {throw "ZIP size mismatch $key"}
            $stream = $entry.Open()
            try {
                if ($source) {
                    # Git hashes the blob header and contents, including a NUL after the size.
                    $hash = [Security.Cryptography.SHA1]::Create()
                    $header = [Text.Encoding]::ASCII.GetBytes("blob $($entry.Length)`0")
                    [void]$hash.TransformBlock($header,0,$header.Length,$header,0)
                } else { $hash = [Security.Cryptography.SHA256]::Create() }
                try { $actual = [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','') }
                finally { $hash.Dispose() }
            } finally { $stream.Dispose() }
            if ($actual -ne $file.hash) {throw "ZIP content mismatch $key"}
            if ($source -and $plan.extract) {
                # Only write regular files from the verified Git list, never ZIP link metadata.
                $root = [IO.Path]::GetFullPath($plan.extract) + '\'
                $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $file.name))
                if (!$target.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {throw 'Unsafe source target'}
                [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $false)
            }
            [void]$expected.Remove($key)
        }
        if ($expected.Count) {throw "Missing entries in $name"}
    } finally { $zip.Dispose() }
    Write-Output "Verified $($files.Count) files in $name"
}
if ($CreatePortable) {
    $zip = [IO.Compression.ZipFile]::Open((Join-Path $Directory $plan.portableName), [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in $plan.portable) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $Directory $file.name),$file.name)
        }
    } finally { $zip.Dispose() }
}
Test-KeyPulseZip $plan.portableName $plan.portable $false
Test-KeyPulseZip $plan.sourceName $plan.source $true
