param(
    [Parameter(Mandatory)] [ValidateSet('PublicKey', 'Sign')] [string] $Operation,
    [Parameter(Mandatory)] [ValidatePattern('^Aegis-Hcs-Ledger-[a-f0-9]{20}$')] [string] $Name,
    [ValidatePattern('^[a-f0-9]{64}$')] [string] $Hash
)

$ErrorActionPreference = 'Stop'
$provider = [System.Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider
if ([System.Security.Cryptography.CngKey]::Exists($Name, $provider)) {
    $key = [System.Security.Cryptography.CngKey]::Open($Name, $provider)
} else {
    if ($Operation -eq 'Sign') { throw 'The ledger signer is missing' }
    $parameters = [System.Security.Cryptography.CngKeyCreationParameters]::new()
    $parameters.Provider = $provider
    $parameters.ExportPolicy = [System.Security.Cryptography.CngExportPolicies]::None
    $parameters.KeyUsage = [System.Security.Cryptography.CngKeyUsages]::Signing
    $curveName = [Text.Encoding]::Unicode.GetBytes('secP256k1' + [char]0)
    $parameters.Parameters.Add([System.Security.Cryptography.CngProperty]::new(
        'ECCCurveName', $curveName, [System.Security.Cryptography.CngPropertyOptions]::None
    ))
    $key = [System.Security.Cryptography.CngKey]::Create(
        [System.Security.Cryptography.CngAlgorithm]::new('ECDSA'), $Name, $parameters
    )
}

try {
    if ($key.ExportPolicy -ne [System.Security.Cryptography.CngExportPolicies]::None) {
        throw 'The ledger signer must be non-exportable'
    }
    $signer = [System.Security.Cryptography.ECDsaCng]::new($key)
    try {
        if ($Operation -eq 'PublicKey') {
            $public = $signer.ExportParameters($false)
            if ($public.Curve.Oid.FriendlyName -ne 'secP256k1') { throw 'Unexpected signer curve' }
            '04' + [Convert]::ToHexString($public.Q.X) + [Convert]::ToHexString($public.Q.Y)
        } else {
            if (-not $Hash) { throw 'Missing digest to sign' }
            [Convert]::ToHexString($signer.SignHash([Convert]::FromHexString($Hash),
                [System.Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation))
        }
    } finally {
        $signer.Dispose()
    }
} finally {
    $key.Dispose()
}
