#!/bin/bash
# Runs one scripts/*.graphql as the PLA Bundles app on the live store.
# `shopify app execute` refuses mutations on non-dev stores, so this uses the app's own token
# (client credentials grant). The secret is typed by Santiago, never saved or printed.
# Usage (from apps/pla-bundles): scripts/run.sh scripts/discount-create.graphql /path/v.json
set -euo pipefail
QUERY_FILE="$1"; VARS_FILE="$2"
SHOP="perfumes-los-angeles.myshopify.com"
CLIENT_ID=$(sed -n 's/^client_id = "\(.*\)"/\1/p' shopify.app.toml)
read -r -s -p "Client secret de PLA Bundles (Dev Dashboard > Credentials): " SECRET; echo
TOKEN=$(curl -sS -X POST "https://$SHOP/admin/oauth/access_token" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "client_id=$CLIENT_ID" --data-urlencode "client_secret=$SECRET" \
  --data-urlencode "grant_type=client_credentials" | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])')
unset SECRET
python3 - "$QUERY_FILE" "$VARS_FILE" > /tmp/pla-bundles-body.json <<'PY'
import json, sys
print(json.dumps({"query": open(sys.argv[1]).read(), "variables": json.load(open(sys.argv[2]))}))
PY
curl -sS -X POST "https://$SHOP/admin/api/2026-07/graphql.json" \
  -H 'Content-Type: application/json' -H "X-Shopify-Access-Token: $TOKEN" \
  --data @/tmp/pla-bundles-body.json | python3 -m json.tool
rm -f /tmp/pla-bundles-body.json
