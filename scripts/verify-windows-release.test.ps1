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

$dnType = [System.Security.Cryptography.X509Certificates.X500DistinguishedName]
$validDn = $dnType::new('CN=Bulle Consulting, O=Bulle Consulting, C=US')
if ((Get-BulleSubjectCommonName -SubjectName $validDn) -cne 'Bulle Consulting') { throw 'Expected exact subject CN.' }
Expect-Failure { Get-BulleSubjectCommonName -SubjectName ($dnType::new('O=Bulle Consulting, C=US')) } 'subject lacking CN but containing matching organization'
Expect-Failure { Get-BulleSubjectCommonName -SubjectName ($dnType::new('OU=Bulle Consulting, C=US')) } 'subject lacking CN but containing matching organizational unit'
Expect-Failure { Get-BulleSubjectCommonName -SubjectName ($dnType::new('CN=Bulle Consulting, CN=Other, C=US')) } 'duplicate CN'
$suffixDn = $dnType::new('CN="Bulle Consulting, LLC", O="Bulle Consulting, LLC", C=US')
$actualSuffix = Get-BulleSubjectCommonName -SubjectName $suffixDn
if ($actualSuffix -cne 'Bulle Consulting, LLC') { throw 'Expected quoted CN to preserve legal suffix.' }
Expect-Failure { Assert-BulleInstallerSignature -Path 'mismatch.exe' -Status 'Valid' -SignatureType 'Authenticode' -Publisher $actualSuffix } 'quoted CN with legal suffix'

$directory = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $directory | Out-Null
try {
    Expect-Failure { Test-BulleWindowsRelease -Directory $directory -ReleaseVersion '1.2.3' } 'missing installers'
    foreach ($suffix in @('-x64', '-arm64')) {
        $name = "BulleBrowser-Setup-1.2.3$suffix.exe"
        Set-Content -LiteralPath (Join-Path $directory $name) -Value 'not an executable, never signed' -Encoding UTF8
    }
    $two = @(Get-BulleWindowsReleaseInstallers -Directory $directory -ReleaseVersion '1.2.3')
    if ($two.Count -ne 2) { throw 'Both configured architecture installers are required; a universal installer is not required.' }
    Set-Content -LiteralPath (Join-Path $directory 'BulleBrowser-Setup-1.2.3.exe') -Value 'not an executable, never signed' -Encoding UTF8
    $three = @(Get-BulleWindowsReleaseInstallers -Directory $directory -ReleaseVersion '1.2.3')
    if ($three.Count -ne 3) { throw 'If produced, the universal installer must also be verified.' }
    Expect-Failure { Test-BulleWindowsRelease -Directory $directory -ReleaseVersion '1.2.3' } 'actual unsigned files on Windows'
} finally {
    Remove-Item -LiteralPath $directory -Recurse -Force
}
Write-Host 'Windows release signature gate tests passed.'
