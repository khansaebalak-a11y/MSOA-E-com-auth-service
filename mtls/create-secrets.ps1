# LAB9 Problem 3 - Kubernetes mTLS Secrets

param(
    [string]$Namespace = "msoa-labs",
    [string]$CertDir = "$PSScriptRoot/certs"
)

$ErrorActionPreference = "Stop"

$services = @(
    "auth-service",
    "catalog-service",
    "inventory-service",
    "orders-service",
    "payments-service",
    "shipping-service"
)

# ---------- Secrets des six microservices ----------

foreach ($s in $services) {

    kubectl -n $Namespace create secret generic "mtls-$s" `
        "--from-file=tls.crt=$CertDir/$s.crt" `
        "--from-file=tls.key=$CertDir/$s.key" `
        "--from-file=ca.crt=$CertDir/ca.crt" `
        --dry-run=client -o yaml | kubectl apply -f -

    if ($LASTEXITCODE -ne 0) {
        throw "Failed to create secret mtls-$s"
    }
}

# ---------- Secret non approuve pour le test 10c ----------

kubectl -n $Namespace create secret generic mtls-rogue `
    "--from-file=tls.crt=$CertDir/rogue-payments-service.crt" `
    "--from-file=tls.key=$CertDir/rogue-payments-service.key" `
    "--from-file=ca.crt=$CertDir/ca.crt" `
    --dry-run=client -o yaml | kubectl apply -f -

if ($LASTEXITCODE -ne 0) {
    throw "Failed to create secret mtls-rogue"
}

# ---------- Verification ----------

kubectl -n $Namespace get secrets | Select-String mtls