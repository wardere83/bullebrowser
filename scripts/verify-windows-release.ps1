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

function Get-BulleSubjectCommonName {
    param([System.Security.Cryptography.X509Certificates.X500DistinguishedName] $SubjectName)
    # Read the actual CN attribute by its OID, not GetNameInfo(SimpleName),
    # which can fall back to O/OU/email. Ambiguous multi-valued or duplicate
    # subjects are rejected conservatively for legacy updater compatibility.
    $commonNames = @()
    foreach ($rdn in $SubjectName.EnumerateRelativeDistinguishedNames($false)) {
        if ($rdn.HasMultipleElements) {
            throw 'Multi-valued signer subject RDN is not supported for the legacy publisher pin.'
        }
        if ($rdn.GetSingleElementType().Value -eq '2.5.4.3') {
            $commonNames += $rdn.GetSingleElementValue()
        }
    }
    if ($commonNames.Count -ne 1 -or [string]::IsNullOrEmpty($commonNames[0])) {
        throw 'Signer subject must contain exactly one non-empty Common Name.'
    }
    return $commonNames[0]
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
            Get-BulleSubjectCommonName -SubjectName $signature.SignerCertificate.SubjectName
        } else { '' }
        Assert-BulleInstallerSignature -Path $installer.Name -Status ([string]$signature.Status) -SignatureType ([string]$signature.SignatureType) -Publisher $publisher
        Write-Host "Verified Authenticode installer: $($installer.Name)"
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    if (-not $ReleaseDirectory -or -not $Version) { throw 'ReleaseDirectory and Version are required.' }
    Test-BulleWindowsRelease -Directory $ReleaseDirectory -ReleaseVersion $Version
}
