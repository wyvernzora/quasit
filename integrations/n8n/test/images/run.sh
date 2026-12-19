#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
worker_image=${1:-quasit-worker:local}
extension_image=${2:-quasit-extension:local}
acp=ghcr.io/wyvernzora/n8n-acp/node@sha256:1c2c761fcbd5f838bb810bea5cfb4fe9aebf60d71f341c41e1c204f87f3cd820
n8n=n8nio/n8n:2.44.4@sha256:c72fa9f1bd9b59626deeb284824c0495625c3f6d894d395d27e241bf192d9900
id=quasit-$(openssl rand -hex 8)
tmp=$(mktemp -d)
root=/opt/n8n/custom
cleanup() {
  docker rm -fv "$id-editor" "$id-worker" >/dev/null 2>&1 || true
  docker network rm "$id" >/dev/null 2>&1 || true
  docker volume rm "$id" "$id-auth" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
docker network create --internal "$id" >/dev/null
docker volume create "$id" >/dev/null
docker run --rm --network none -v "$id:$root" "$acp" >/dev/null
fingerprint() {
  docker run --rm --network none -v "$id:$root:ro" --entrypoint sh "$extension_image" \
    -c "cd $root/n8n-nodes-acp && find . -type f -exec sha256sum {} + | sort"
}
before=$(fingerprint)
test -n "$before"
for i in 1 2; do
  docker run --rm --network none -v "$id:$root" "$extension_image"
done
test "$before" = "$(fingerprint)"

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=worker -addext subjectAltName=DNS:worker \
  -keyout "$tmp/key" -out "$tmp/cert" 2>/dev/null
chmod 644 "$tmp/key"
docker volume create "$id-auth" >/dev/null
docker run --rm --network none -v "$id-auth:/home/node" --entrypoint node "$worker_image" \
  -e 'require("node:fs").writeFileSync("/home/node/auth.json", JSON.stringify({openai:{type:"api_key",key:"synthetic"}}), {mode:0o600})'
docker run -d --name "$id-worker" --network "$id" --network-alias worker \
  -v "$tmp/key:/key:ro" -v "$tmp/cert:/cert:ro" \
  -v "$PWD/provider.mjs:/provider.mjs:ro" -v "$PWD/tool-script.mjs:/tool-script.mjs:ro" \
  -e NODE_OPTIONS=--import=/provider.mjs -v "$id-auth:/home/node" -e QUASIT_AUTH_PATH=/home/node/auth.json -e QUASIT_MODELS=openai/gpt-4.1 \
  -e QUASIT_TOKEN=synthetic-worker-secret-for-local-smoke -e QUASIT_HOST=0.0.0.0 \
  -e QUASIT_TLS_CERT=/cert -e QUASIT_TLS_KEY=/key \
  -e QUASIT_METRICS_HOST=0.0.0.0 -e QUASIT_METRICS_PORT=9464 "$worker_image" >/dev/null
docker run -d --name "$id-editor" --network "$id" -v "$id:$root:ro" \
  -v "$tmp/cert:/cert:ro" -v "$PWD:/fixtures:ro" -e N8N_CUSTOM_EXTENSIONS="$root" \
  -e N8N_DIAGNOSTICS_ENABLED=false -e N8N_VERSION_NOTIFICATIONS_ENABLED=false \
  -e N8N_TEMPLATES_ENABLED=false -e N8N_PERSONALIZATION_ENABLED=false \
  "$n8n" >/dev/null

for i in {1..60}; do
  if [ "$(docker inspect -f '{{.State.Health.Status}}' "$id-worker")" = healthy ]; then break; fi
  sleep 1
done
test "$(docker inspect -f '{{.State.Health.Status}}' "$id-worker")" = healthy
docker exec "$id-editor" node /fixtures/smoke.mjs
docker stop -t 20 "$id-worker" >/dev/null
test "$(docker inspect -f '{{.State.ExitCode}}' "$id-worker")" = 0
echo 'Packaged smoke passed, worker stopped cleanly'
