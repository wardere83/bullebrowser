$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'verify-windows-release.ps1')

function Expect-Failure {
    param([scriptblock] $Action, [string] $Description)
    $failed = $false
    try { & $Action } catch { $failed = $true }
    if (-not $failed) { throw "Expected rejection: $Description" }
    Write-Host "Rejected: $Description"
}

Assert-BulleInstallerSignature -Path 'good.exe' -Status 'Valid' -SignatureType 'Authenticode' -Publisher 'Bulle Consulting'
Expect-Failure { Assert-BulleInstallerSignature -Path 'unsigned.exe' -Status 'NotSigned' -SignatureType 'None' -Publisher '' } 'unsigned executable'
Expect-Failure { Assert-BulleInstallerSignature -Path 'wrong.exe' -Status 'Valid' -SignatureType 'Authenticode' -Publisher 'Bulle Consulting, LLC' } 'different legacy publisher'
Expect-Failure { Assert-BulleInstallerSignature -Path 'bad.exe' -Status 'HashMismatch' -SignatureType 'Authenticode' -Publisher 'Bulle Consulting' } 'modified installer'
Expect-Failure { Assert-BulleInstallerSignature -Path 'catalog.exe' -Status 'Valid' -SignatureType 'Catalog' -Publisher 'Bulle Consulting' } 'catalog signature rather than embedded Authenticode'

$directory = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $directory | Out-Null
try {
    Expect-Failure { Test-BulleWindowsRelease -Directory $directory -ReleaseVersion '1.2.3' } 'missing installers'
    foreach ($suffix in @('-x64', '-arm64', '')) {
        $name = "BulleBrowser-Setup-1.2.3$suffix.exe"
        Set-Content -LiteralPath (Join-Path $directory $name) -Value 'not an executable, never signed' -Encoding UTF8
    }
    Expect-Failure { Test-BulleWindowsRelease -Directory $directory -ReleaseVersion '1.2.3' } 'actual unsigned files on Windows'
} finally {
    Remove-Item -LiteralPath $directory -Recurse -Force
}
Write-Host 'Windows release signature gate tests passed.'
