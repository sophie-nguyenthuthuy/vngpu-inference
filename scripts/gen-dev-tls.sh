#!/usr/bin/env bash
# Generate a self-signed CA + gateway + worker cert for local development.
# Production uses step-ca with SPIFFE identities — see infra/k8s.
set -euo pipefail
dir="$(dirname "$0")/../secrets/dev-tls"
mkdir -p "$dir"
cd "$dir"

if [[ -f ca.pem ]]; then
  echo "dev TLS already exists at $dir; remove to regenerate"
  exit 0
fi

openssl genrsa -out ca.key 4096 2>/dev/null
openssl req -x509 -new -nodes -key ca.key -sha256 -days 3650 \
  -subj "/CN=vngpu-dev-ca" -out ca.pem

for who in gateway worker; do
  openssl genrsa -out "$who.key" 4096 2>/dev/null
  openssl req -new -key "$who.key" -subj "/CN=$who.vngpu.local" -out "$who.csr"
  openssl x509 -req -in "$who.csr" -CA ca.pem -CAkey ca.key -CAcreateserial \
    -out "$who.pem" -days 825 -sha256 \
    -extfile <(printf "subjectAltName=DNS:%s,DNS:localhost\n" "$who.vngpu.local") 2>/dev/null
  rm "$who.csr"
done
rm -f ca.srl
echo "✓ dev TLS material in $dir"
