#!/usr/bin/env bash
# Smoke-test the server image: build/container-smoke.sh <image>
#
# Needs docker, curl and jq. Uses no network inside the containers apart from the published health
# port, and no model provider. Every container and volume it creates is removed on exit.
set -euo pipefail

image=${1:?Usage: build/container-smoke.sh <image>}
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/quasit-container-smoke.XXXXXX")
# Named after the temporary directory's random suffix, so that two runs, or a run and a process
# that reuses its PID, do not share names.
prefix="quasit-smoke-${tmp##*.}"
# Only what this run has created is listed, so cleanup never removes anyone else's container or volume.
containers=()
volumes=()

cleanup() {
  local status=$?
  for container in ${containers[@]+"${containers[@]}"}; do docker rm -f "$container" >/dev/null 2>&1 || true; done
  for volume in ${volumes[@]+"${volumes[@]}"}; do docker volume rm -f "$volume" >/dev/null 2>&1 || true; done
  chmod -R u+w "$tmp" 2>/dev/null || true
  rm -rf "$tmp"
  if [ "$status" -ne 0 ]; then echo "container smoke test FAILED" >&2; fi
  exit "$status"
}
trap cleanup EXIT
# The Docker CLI exits with a status when interrupted instead of dying from the signal, so bash would
# carry on with the next check. Stop instead, and let the EXIT trap clean up.
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  echo "not ok - $*" >&2
  for container in ${containers[@]+"${containers[@]}"}; do
    echo "--- logs of $container" >&2
    docker logs "$container" 2>&1 | tail -20 >&2 || true
  done
  exit 1
}
pass() { echo "ok - $*"; }

# Start a detached container named "$prefix-$1" and set $server to its name. `docker create` fails
# when the name is taken, so a container is remembered for cleanup only once it is this run's own.
start() {
  server="$prefix-$1"
  shift
  docker create --name "$server" "$@" >/dev/null || fail "could not create container $server"
  containers+=("$server")
  docker start "$server" >/dev/null || fail "could not start container $server"
}

# Create the volume "$prefix-$1". `docker volume create` succeeds for a name that exists, so the
# volume is labelled with this run's prefix and remembered for cleanup only if the label is there.
volume() {
  local name="$prefix-$1"
  if docker volume inspect "$name" >/dev/null 2>&1; then fail "volume $name already exists"; fi
  docker volume create --label "quasit-smoke=$prefix" "$name" >/dev/null || fail "could not create volume $name"
  [ "$(docker volume inspect -f '{{index .Labels "quasit-smoke"}}' "$name")" = "$prefix" ] ||
    fail "volume $name is not this run's"
  volumes+=("$name")
}

# Wait up to $1 seconds until the command after it succeeds.
within() {
  local seconds=$1
  shift
  local deadline=$((SECONDS + seconds))
  until "$@" >/dev/null 2>&1; do
    if [ "$SECONDS" -ge "$deadline" ]; then return 1; fi
    sleep 0.5
  done
}

healthy() { [ "$(docker inspect -f '{{.State.Health.Status}}' "$1")" = healthy ]; }
logged() { docker logs "$1" 2>/dev/null | jq -e --slurp "any(.[]; $2)"; }

# A workspace directory that the container's node user (uid 1000) can read whatever the host user.
workspace() {
  mkdir -p "$tmp/$1/tasks"
  echo "$tmp/$1"
}
chmod 755 "$tmp"

# 1. An empty workspace mounted read-only: the container becomes healthy, /healthz answers through a
#    published port and the ready line is JSON.
empty=$(workspace empty)
chmod -R a+rX "$empty"
first_state="$prefix-state-first"
volume state-first
start empty -p 127.0.0.1::8080 -v "$empty:/workspace:ro" -v "$first_state:/state" "$image"
within 60 healthy "$server" || fail "the container did not report healthy within 60 s"
address=$(docker port "$server" 8080/tcp | head -n 1)
status=$(curl -sS --max-time 5 -o "$tmp/healthz" -w '%{http_code}' "http://$address/healthz") ||
  fail "GET /healthz through $address got no answer"
[ "$status" = 200 ] || fail "GET /healthz answered status $status, not 200"
printf 'ok\n' | cmp -s - "$tmp/healthz" || fail "GET /healthz answered '$(cat "$tmp/healthz")', not exactly ok and a newline"
docker logs "$server" 2>/dev/null | head -n 1 |
  jq -e '.level == "info" and .msg == "ready" and .workspace == "/workspace" and .tasks == 0 and .healthPort == 8080' \
    >/dev/null || fail "the first line is not the ready line as JSON with healthPort 8080"
pass "an empty read-only workspace starts healthy, /healthz answers 200 on $address and ready is JSON"

# 2. The server runs as an unprivileged user and is PID 1 itself.
uid=$(docker exec "$server" id -u)
[ "$uid" != 0 ] || fail "the server runs as root"
pid1=$(docker exec "$server" sh -c 'tr "\0" " " </proc/1/cmdline')
case "$pid1" in "node /app/dist/main.js serve "*) ;; *) fail "PID 1 is '$pid1', not node running the CLI" ;; esac
pass "the server runs as uid $uid and PID 1 is node"

# 3. docker stop delivers SIGTERM to the server, which drains and exits 0 well inside the timeout.
began=$SECONDS
docker stop -t 30 "$server" >/dev/null
took=$((SECONDS - began))
[ "$took" -lt 10 ] || fail "docker stop took $took s of its 30 s timeout"
code=$(docker inspect -f '{{.State.ExitCode}}' "$server")
[ "$code" = 0 ] || fail "the server exited with status $code after docker stop"
logged "$server" '.msg == "stopping" and .signal == "SIGTERM"' >/dev/null || fail "no stopping line for SIGTERM"
logged "$server" '.msg == "stopped"' >/dev/null || fail "no stopped line"
pass "docker stop ended the server with status 0 in $took s, after stopping and stopped lines"

# 4. A TypeScript source polled every second triggers a TypeScript workflow, with the workspace
#    read-only and history on a named volume.
polled=$(workspace polled)
items='{ type: object, properties: { items: { type: array } }, required: [items] }'
mkdir -p "$polled/tasks/claim" "$polled/tasks/flow"
printf 'description: Claim one item\ndriver: typescript\ninput: { type: object }\noutput: %s\n' "$items" \
  >"$polled/tasks/claim/task.yaml"
echo 'export default () => ({ items: [1] });' >"$polled/tasks/claim/task.ts"
printf 'description: Count the items\ndriver: typescript\ninput: %s\noutput: { type: object }\n%s\n' "$items" \
  'triggers: [{ source: claim, every: 1 }]' >"$polled/tasks/flow/task.yaml"
echo 'export default (input: { items: unknown[] }) => ({ count: input.items.length });' >"$polled/tasks/flow/task.ts"
chmod -R a+rX "$polled"
chmod -R a-w "$polled"
state="$prefix-state"
volume state
start polled --network none -v "$polled:/workspace:ro" -v "$state:/state" "$image"
within 30 logged "$server" '.msg == "run finished" and .outcome == "succeeded"' ||
  fail "no run finished with outcome succeeded within 30 s"
run_id=$(docker logs "$server" 2>/dev/null | jq -r --slurp \
  'map(select(.msg == "run finished" and .outcome == "succeeded"))[0].runId')
docker stop -t 30 "$server" >/dev/null
pass "a polled trigger ran its workflow to succeeded as run $run_id"

# 5. A second container on the same state volume lists that run with the CLI, from /state.
listed=$(docker run --rm --network none -v "$state:/state" "$image" runs list) || fail "runs list failed"
echo "$listed" | jq -e --slurp --arg id "$run_id" 'any(.[]; .runId == $id and .status == "succeeded")' >/dev/null ||
  fail "runs list in a second container does not show run $run_id as succeeded"
pass "a second container on the state volume lists run $run_id as succeeded"

# 6. Fresh named volumes take /state and /credentials as node with mode 700. On an empty credentials
#    volume the server creates the file that QUASIT_AUTH_PATH names, and that file keeps its owner and
#    mode, and stays readable and writable, in the next containers.
credentials="$prefix-credentials"
volume credentials
fresh_state="$prefix-state-fresh"
volume state-fresh
modes=$(docker run --rm --network none -v "$fresh_state:/state" -v "$credentials:/credentials" --entrypoint stat \
  "$image" -c '%n %U %a' /state /credentials | tr '\n' ' ')
[ "$modes" = "/state node 700 /credentials node 700 " ] ||
  fail "fresh volumes are '$modes', not owned by node with mode 700"
start credentials --network none -v "$empty:/workspace:ro" -v "$fresh_state:/state" \
  -v "$credentials:/credentials" "$image"
within 30 healthy "$server" || fail "the server on an empty credentials volume did not report healthy within 30 s"
auth=$(docker exec "$server" printenv QUASIT_AUTH_PATH)
[ "$auth" = /credentials/auth.json ] || fail "QUASIT_AUTH_PATH is '$auth', not /credentials/auth.json"
docker stop -t 30 "$server" >/dev/null
check_credentials='stat -c "%u %a" "$QUASIT_AUTH_PATH" && cat "$QUASIT_AUTH_PATH" >/dev/null && printf "{}\n" >"$QUASIT_AUTH_PATH"'
for container in second third; do
  owner=$(docker run --rm --network none -v "$credentials:/credentials" --entrypoint sh "$image" -c \
    "$check_credentials" 2>&1) || fail "the $container container could not read and write \$QUASIT_AUTH_PATH: $owner"
  [ "$owner" = "1000 600" ] || fail "in the $container container the credential file is '$owner', not '1000 600'"
done
pass "fresh volumes are node's with mode 700, the server created $auth, and it kept uid 1000 and mode 600"

# 7. A read-only root filesystem with only the three mounts writable elsewhere, and no writable /tmp,
#    runs the polled workflow. Any write outside the mounts fails.
start read-only --read-only --network none -v "$polled:/workspace:ro" -v "$state:/state" \
  -v "$credentials:/credentials" "$image"
within 30 logged "$server" '.msg == "run finished" and .outcome == "succeeded"' ||
  fail "no run finished with outcome succeeded within 30 s on a read-only root filesystem"
docker stop -t 30 "$server" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$server")" = 0 ] || fail "the read-only server did not exit with 0"
pass "a read-only root filesystem without a writable /tmp runs the workflow"

# 8. The ticket example runs in the image with its scripted provider and no network. The demo
#    writes history/ under its working directory, which is a tmpfs here, so the host keeps no file
#    that the container's user owns.
tickets=$(workspace tickets)
cp -R "$here/../examples/tickets/tasks/." "$tickets/tasks/"
chmod -R a+rX "$tickets"
demo=$(docker run --rm --network none --tmpfs /workspace:uid=1000,gid=1000 -v "$tickets/tasks:/workspace/tasks:ro" \
  -w /workspace "$image" demo open) ||
  fail "quasit demo open failed in the image"
echo "$demo" | jq -e '.output == {"status": "routed", "queue": "orders"}' >/dev/null ||
  fail "quasit demo open printed $demo"
pass "the ticket example routes its ticket in the image without a network"
