#!/usr/bin/env bash
# Rebuilds seed/logvault-half-migrated.archive.gz deterministically.
# Requires Docker and a root `npm install` (for tsx + mongodb).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="logvault-seed-$$"
OUT="$ROOT/seed/logvault-half-migrated.archive.gz"

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker run -d --rm --name "$NAME" -p 127.0.0.1::27017 mongo:7.0 >/dev/null
PORT="$(docker port "$NAME" 27017/tcp | head -n1 | awk -F: '{print $NF}')"

for _ in $(seq 1 60); do
  if docker exec "$NAME" mongosh --quiet --eval 'db.adminCommand({ ping: 1 }).ok' 2>/dev/null | grep -q '^1$'; then
    break
  fi
  sleep 1
done

(
  cd "$ROOT"
  MONGO_URL="mongodb://127.0.0.1:${PORT}/logvault" npx tsx scripts/generate-seed.ts
)

docker exec "$NAME" mongodump --gzip --archive --db logvault > "$OUT"
echo "wrote $OUT"
