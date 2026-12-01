[CmdletBinding()]
param(
    [string]$Hosts = ""
)

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$stateDir = Join-Path $repo ".lan-sync"
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null

$names = @("localhost")
if ($Hosts) {
    $names += ($Hosts -split ",") | ForEach-Object { $_.Trim() } | Where-Object { $_ }
}
$names = $names | Select-Object -Unique

$cert = New-SelfSignedCertificate `
    -DnsName $names `
    -CertStoreLocation "Cert:\CurrentUser\My" `
    -KeyExportPolicy Exportable `
    -KeyAlgorithm RSA `
    -KeyLength 2048 `
    -HashAlgorithm SHA256 `
    -NotAfter (Get-Date).AddYears(3) `
    -FriendlyName "Concilio LAN sync"

$passPath = Join-Path $stateDir "pfx-pass"
$passText = -join ((1..32) | ForEach-Object { "{0:x}" -f (Get-Random -Maximum 16) })
[System.IO.File]::WriteAllText($passPath, $passText)
$secure = ConvertTo-SecureString $passText -AsPlainText -Force
Export-PfxCertificate -Cert $cert -FilePath (Join-Path $stateDir "lan-sync.pfx") -Password $secure | Out-Null
Export-Certificate -Cert $cert -FilePath (Join-Path $stateDir "cert.cer") | Out-Null

Write-Host "Wrote $($names -join ', ') certificates to $stateDir"
Write-Host "Preferred: install mkcert, then npm run sync:certs, and install the mkcert CA on the iPad."
Write-Host "Fallback: install cert.cer on the iPad so Safari trusts this laptop."
