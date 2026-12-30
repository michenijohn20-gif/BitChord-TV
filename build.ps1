# Packs samsung-tv/app into BitChord.wgt. The package is unsigned: the installer signs it for your TV.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$app = Join-Path $PSScriptRoot 'app'
$out = Join-Path $PSScriptRoot 'BitChord.wgt'
if (Test-Path $out) { Remove-Item $out }
$zip = [IO.Compression.ZipFile]::Open($out, 'Create')
try {
    Get-ChildItem $app -Recurse -File | ForEach-Object {
        # Tizen needs forward slashes, which Windows PowerShell's own zipping does not write.
        $name = $_.FullName.Substring($app.Length + 1).Replace('\', '/')
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $name)
    }
} finally { $zip.Dispose() }
Write-Output "Built $out ($([Math]::Round((Get-Item $out).Length / 1KB)) KB)"
