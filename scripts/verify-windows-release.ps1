# Fail closed for Windows release installers, including the existing v0.2.117
# clients that pin the publisher's exact Common Name to Bulle Consulting.
[CmdletBinding()]
param(
    [string] $ReleaseDirectory,
    [string] $Version
)

$ErrorActionPreference = 'Stop'

function Assert-BulleInstallerSignature {
    param(
        [string] $Path,
        [string] $Status,
        [string] $SignatureType,
        [string] $Publisher
    )
    if ($Status -ne 'Valid' -or $SignatureType -ne 'Authenticode' -or $Publisher -cne 'Bulle Consulting') {
        throw "Windows installer signature verification failed: $Path (status=$Status, type=$SignatureType, publisher=$Publisher). Expected a valid embedded Authenticode signature from Bulle Consulting."
    }
}

function Get-BulleWindowsReleaseInstallers {
    param([string] $Directory, [string] $ReleaseVersion)
    if ($ReleaseVersion -notmatch '^\d+\.\d+\.\d+$') {
        throw 'Expected a concrete semver release version.'
    }
    $required = @(
        "BulleBrowser-Setup-$ReleaseVersion-x64.exe",
        "BulleBrowser-Setup-$ReleaseVersion-arm64.exe"
    )
    foreach ($name in $required) {
        if (-not (Test-Path -LiteralPath (Join-Path $Directory $name) -PathType Leaf)) {
            throw "Required installer missing: $name"
        }
    }
    # Verify every top-level .exe that the publisher will upload, including
    # the universal installer if electron-builder emits one. The configured
    # architecture-specific NSIS targets are mandatory; universal is optional.
    Get-ChildItem -LiteralPath $Directory -Filter '*.exe' -File
}

function Test-BulleWindowsRelease {
    param([string] $Directory, [string] $ReleaseVersion)
    foreach ($installer in Get-BulleWindowsReleaseInstallers -Directory $Directory -ReleaseVersion $ReleaseVersion) {
        $signature = Get-AuthenticodeSignature -LiteralPath $installer.FullName
        $publisher = if ($signature.SignerCertificate) {
            $signature.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
        } else { '' }
        Assert-BulleInstallerSignature -Path $installer.Name -Status ([string]$signature.Status) -SignatureType ([string]$signature.SignatureType) -Publisher $publisher
        Write-Host "Verified Authenticode installer: $($installer.Name)"
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    if (-not $ReleaseDirectory -or -not $Version) { throw 'ReleaseDirectory and Version are required.' }
    Test-BulleWindowsRelease -Directory $ReleaseDirectory -ReleaseVersion $Version
}
