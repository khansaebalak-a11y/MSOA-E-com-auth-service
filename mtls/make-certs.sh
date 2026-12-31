#!/bin/sh

# LAB9 Problem 3 - Team Certificate Authority
# One certificate per microservice.

set -eu

OUT=certs
DAYS=365

SERVICES="auth-service catalog-service inventory-service orders-service payments-service shipping-service"

if [ -f "$OUT/ca.key" ]; then
    echo "CA already exists. Keep the existing team CA."
    exit 1
fi

mkdir -p "$OUT"

umask 077

# ---------- 1. Team Certificate Authority ----------

openssl genpkey -quiet \
    -algorithm RSA \
    -pkeyopt rsa_keygen_bits:2048 \
    -out "$OUT/ca.key"

cat > "$OUT/ca.cnf" <<CNF
[req]
prompt = no
distinguished_name = dn
x509_extensions = v3_ca

[dn]
CN = msoa-team-ca
O = MSOA E-com 8

[v3_ca]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
CNF

openssl req -x509 -new \
    -key "$OUT/ca.key" \
    -days "$DAYS" \
    -sha256 \
    -config "$OUT/ca.cnf" \
    -out "$OUT/ca.crt"

# ---------- 2. Service certificate generation ----------

sign_service() {

    name=$1
    ca_key=$2
    ca_crt=$3
    prefix=$4

    openssl genpkey -quiet \
        -algorithm RSA \
        -pkeyopt rsa_keygen_bits:2048 \
        -out "$OUT/$prefix$name.key"

    cat > "$OUT/$prefix$name.cnf" <<CNF
[req]
prompt = no
distinguished_name = dn

[dn]
CN = $name
O = MSOA E-com 8

[ext]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth, clientAuth
subjectAltName = DNS:$name, DNS:$name.msoa-labs.svc, DNS:$name.msoa-labs.svc.cluster.local, DNS:localhost
CNF

    openssl req -new \
        -key "$OUT/$prefix$name.key" \
        -config "$OUT/$prefix$name.cnf" \
        -out "$OUT/$prefix$name.csr"

    openssl x509 -req \
        -in "$OUT/$prefix$name.csr" \
        -CA "$ca_crt" \
        -CAkey "$ca_key" \
        -CAcreateserial \
        -days "$DAYS" \
        -sha256 \
        -extfile "$OUT/$prefix$name.cnf" \
        -extensions ext \
        -out "$OUT/$prefix$name.crt"

    rm -f "$OUT/$prefix$name.csr"
}

# ---------- 3. Certificates for the six services ----------

for s in $SERVICES; do

    sign_service "$s" "$OUT/ca.key" "$OUT/ca.crt" ""

    openssl verify \
        -CAfile "$OUT/ca.crt" \
        "$OUT/$s.crt"

done

# ---------- 4. Untrusted CA for test 10c only ----------

openssl genpkey -quiet \
    -algorithm RSA \
    -pkeyopt rsa_keygen_bits:2048 \
    -out "$OUT/rogue-ca.key"

sed 's/msoa-team-ca/rogue-ca/' \
    "$OUT/ca.cnf" > "$OUT/rogue-ca.cnf"

openssl req -x509 -new \
    -key "$OUT/rogue-ca.key" \
    -days "$DAYS" \
    -sha256 \
    -config "$OUT/rogue-ca.cnf" \
    -out "$OUT/rogue-ca.crt"

sign_service \
    payments-service \
    "$OUT/rogue-ca.key" \
    "$OUT/rogue-ca.crt" \
    "rogue-"

# ---------- 5. Temporary files cleanup ----------

rm -f "$OUT"/*.cnf "$OUT"/*.srl

chmod 644 "$OUT"/*.crt

echo "Done: $(ls "$OUT" | wc -l) files in $OUT/"