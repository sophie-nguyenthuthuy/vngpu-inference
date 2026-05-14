#!/usr/bin/env bash
# Quick end-to-end smoke check against a running local stack.
set -euo pipefail

BASE="${BASE_URL:-http://localhost:8080}"
KEY="${VNGPU_API_KEY:-}"

if [[ -z "$KEY" ]]; then
  echo "VNGPU_API_KEY not set. Run \`make seed\` to create one, then re-run."
  exit 2
fi

echo "→ /healthz"
curl -fsSL "$BASE/healthz" | jq .

echo "→ /v1/models"
curl -fsSL "$BASE/v1/models" -H "authorization: Bearer $KEY" | jq '.data[].id'

echo "→ /v1/chat/completions (non-stream)"
curl -fsSL "$BASE/v1/chat/completions" \
  -H "authorization: Bearer $KEY" \
  -H "content-type: application/json" \
  -d '{"model":"stub","messages":[{"role":"user","content":"Xin chào"}],"max_tokens":32}' \
  | jq '{choices: .choices[0].message.content, usage: .usage, vngpu: .vngpu}'

echo "→ /v1/chat/completions (stream — first 5 chunks)"
curl -fsSL -N "$BASE/v1/chat/completions" \
  -H "authorization: Bearer $KEY" \
  -H "content-type: application/json" \
  -d '{"model":"stub","messages":[{"role":"user","content":"Xin chào"}],"stream":true,"max_tokens":32}' \
  | head -n 10

echo "✓ smoke OK"
