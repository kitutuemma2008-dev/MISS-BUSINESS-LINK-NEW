#!/usr/bin/env bash
set -euo pipefail

PORT=8787
BASE="http://127.0.0.1:${PORT}"
LOG=".tmp-cloudflare-smoke.log"
HEADERS=".tmp-cloudflare-smoke-headers"
BODY=".tmp-cloudflare-smoke-body"

cleanup() {
  if [ -n "${SERVER_PID:-}" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

echo "Starting local Cloudflare Worker..."

npx --yes wrangler@4.177.0 dev --local --ip 127.0.0.1 --port "$PORT" > "$LOG" 2>&1 &
SERVER_PID=$!

READY=0
for i in $(seq 1 30); do
  if curl -fsS "$BASE/" -o /dev/null 2>/dev/null; then
    READY=1
    break
  fi
  sleep 2
done

if [ "$READY" -ne 1 ]; then
  echo "FAIL: Worker did not start."
  cat "$LOG"
  exit 1
fi

echo "PASS: Worker started."

echo
echo "Testing storefront..."
curl -fsS "$BASE/" -o "$BODY"
echo "PASS: Homepage returned HTTP 200."

echo
echo "Testing admin page..."
curl -fsS "$BASE/admin.html" -o "$BODY"
echo "PASS: Admin page returned HTTP 200."

echo
echo "Testing admin API routing..."
STATUS=$(curl -sS -D "$HEADERS" -o "$BODY" -w '%{http_code}' \
  "$BASE/.netlify/functions/admin-check")

if [ "$STATUS" != "401" ]; then
  echo "FAIL: Expected unauthenticated HTTP 401, received $STATUS."
  cat "$BODY"
  exit 1
fi
echo "PASS: Admin API returned HTTP 401 without authentication."

echo
echo "Checking API security headers..."
grep -qi '^x-content-type-options: nosniff' "$HEADERS"
grep -qi '^cache-control: no-store' "$HEADERS"
echo "PASS: API security headers and no-store cache policy."

echo
echo "Testing unknown API route..."
STATUS=$(curl -sS -o "$BODY" -w '%{http_code}' \
  "$BASE/.netlify/functions/not-a-real-function")

if [ "$STATUS" != "404" ]; then
  echo "FAIL: Expected HTTP 404, received $STATUS."
  exit 1
fi
echo "PASS: Unknown API route returned HTTP 404."

echo
echo "CLOUDFLARE RUNTIME SMOKE TEST PASSED."
