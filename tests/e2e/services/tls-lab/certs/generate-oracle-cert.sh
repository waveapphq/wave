#!/usr/bin/env bash
# Test-only Oracle TCPS leaf signed by the WAVE Test CA; the key is encrypted because orapki needs it.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"
CA_DIR="$(cd "$SCRIPT_DIR/../../../simulators/https/certs" && pwd)"
# Must match the key password in services/oracle/start.sh.
ORACLE_KEY_PASSWORD="Wave-Oracle-Key-1"

openssl req -newkey rsa:2048 -nodes \
  -keyout oracle-plain.key -out oracle.csr \
  -subj "/CN=wave-e2e-oracle-tls/O=WAVE Test"
# The container name wave-e2e-oracle is left out on purpose, for the far-name negative test.
cat > oracle-ext.cnf <<EXT
[v3_req]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid, issuer
subjectAltName = DNS:localhost,IP:127.0.0.1,IP:10.0.2.2,DNS:oracle
EXT
openssl x509 -req -in oracle.csr \
  -CA "$CA_DIR/ca.pem" -CAkey "$CA_DIR/ca.key" -set_serial "0x$(openssl rand -hex 16)" \
  -out oracle.crt -days 3650 \
  -extfile oracle-ext.cnf -extensions v3_req

openssl pkcs8 -topk8 -v2 aes256 -in oracle-plain.key \
  -passout "pass:$ORACLE_KEY_PASSWORD" -out oracle.key

rm -f oracle.csr oracle-ext.cnf oracle-plain.key

echo "oracle server certificate generated:"
ls -la oracle.key oracle.crt
