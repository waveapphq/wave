#!/bin/bash
# Builds the server wallet with orapki, then runs the image's own entrypoint.
set -euo pipefail

WALLET=/opt/oracle/wallet
# Must match ORACLE_KEY_PASSWORD in services/tls-lab/certs/generate-oracle-cert.sh.
KEY_PASSWORD=Wave-Oracle-Key-1
WALLET_PASSWORD=Wave-Oracle-Wallet-1

if [ ! -f "$WALLET/cwallet.sso" ]; then
  work=$(mktemp -d /opt/oracle/wallet-XXXXXX)
  orapki wallet create -wallet "$work" -pwd "$WALLET_PASSWORD" -auto_login -nologo
  orapki wallet import_private_key -wallet "$work" -pwd "$WALLET_PASSWORD" \
    -pvtkeyfile /wave/tls/oracle.key -pvtkeypwd "$KEY_PASSWORD" \
    -cert /wave/tls/oracle.crt -cacert /wave/tls/ca.pem -nologo
  rm -rf "$WALLET"
  mv "$work" "$WALLET"
fi

exec /opt/oracle/container-entrypoint.sh "$@"
