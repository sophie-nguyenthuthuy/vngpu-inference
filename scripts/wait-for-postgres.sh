#!/usr/bin/env bash
set -euo pipefail
host="${POSTGRES_HOST:-localhost}"
port="${POSTGRES_PORT:-5432}"
for i in {1..30}; do
  if (echo > "/dev/tcp/$host/$port") 2>/dev/null; then
    echo "postgres up at $host:$port"
    exit 0
  fi
  sleep 1
done
echo "postgres at $host:$port did not come up in 30s" >&2
exit 1
