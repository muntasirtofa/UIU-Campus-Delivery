#!/usr/bin/env bash
# Starts the whole product in a GitHub codespace, with sample people and deliveries.
set -euo pipefail
cd "$(dirname "$0")/.."
secret() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9'; }
[ -f .env ] || printf 'DB_PASSWORD=%s\nAPP_SECRET=%s%s\nDEMO_PASSWORD=%s\n' "$(secret)" "$(secret)" "$(secret)" "$(secret | head -c 12)" > .env
docker compose up --build --detach --wait
password=$(sed -n 's/^DEMO_PASSWORD=//p' .env)
docker compose exec -T app python -m app.cli seed-demo --password "$password" || true  # says so when it is already there
echo
echo "Campus Delivery is running. Open port 8000 in the Ports tab."
echo "Sign in as admin@, customer@ or partner@demo.uiu.ac.bd with the password: $password"
