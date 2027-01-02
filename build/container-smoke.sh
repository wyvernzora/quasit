#!/usr/bin/env bash
# Smoke-test the server image: build/container-smoke.sh <image>
#
# Needs docker, curl and jq. Pulls the pinned Postgres image. Uses no model provider. The containers
# have no network, or only a network this run creates for the database. Every container,
# volume and network it creates is removed on exit.
set -euo pipefail

image=${1:?Usage: build/container-smoke.sh <image>}
# Postgres 19, the version CI tests against.
postgres=postgres@sha256:f8f9045d6c44914ba11f543c384de341695e210d2af440c6b82a409de20a80c6
tmp=$(mktemp -d "${TMPDIR:-/tmp}/quasit-container-smoke.XXXXXX")
# Named after the temporary directory's random suffix, so that two runs, or a run and a process
# that reuses its PID, do not share names.
prefix="quasit-smoke-${tmp##*.}"
# Only what this run has created is listed, so cleanup never removes anyone else's container, volume
# or network.
containers=()
volumes=()
networks=()

cleanup() {
  local status=$?
  for container in ${containers[@]+"${containers[@]}"}; do docker rm -fv "$container" >/dev/null 2>&1 || true; done
  for volume in ${volumes[@]+"${volumes[@]}"}; do docker volume rm -f "$volume" >/dev/null 2>&1 || true; done
  for network in ${networks[@]+"${networks[@]}"}; do docker network rm "$network" >/dev/null 2>&1 || true; done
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

# Create the network "$prefix-$1". `docker network create` fails when the name is taken, so the
# network is remembered for cleanup only once it is this run's own.
network() {
  local name="$prefix-$1"
  docker network create --label "quasit-smoke=$prefix" "$name" >/dev/null || fail "could not create network $name"
  networks+=("$name")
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
exited() { [ "$(docker inspect -f '{{.State.Status}}' "$1")" = exited ]; }
# /healthz answers 503 until start-up has completed, so a server whose start-up fails never reports
# healthy. Waiting for either reports that failure as soon as the container exits.
started() { healthy "$1" || exited "$1"; }
# Wait up to $2 seconds for the container $1 to report healthy, and fail at once if it exits first.
wait_healthy() {
  within "$2" started "$1" || fail "$1 did not report healthy within $2 s"
  healthy "$1" || fail "$1 exited before it reported healthy"
}
logged() { docker logs "$1" 2>/dev/null | jq -e --slurp "any(.[]; $2)"; }
# Every reader below consumes its whole input. Under pipefail, a reader that stops early, such as
# `head` or `grep -q`, can kill the writer with SIGPIPE and fail a pipeline whose answer was right.
ready() { docker logs "$1" 2>/dev/null | jq -e --slurp ".[0] | ($2)"; }
# GET a path of the API, or POST the JSON body $3 to it, from inside the container, which is the only
# place its loopback port is reachable from, and print the JSON body of the answer.
api() {
  docker exec "$1" node -e "const [path, body] = process.argv.slice(1);
    const sent = body && { method: 'POST', headers: { 'content-type': 'application/json' }, body };
    fetch('http://127.0.0.1:8081' + path, sent).then(async r => {
      if (!r.ok) throw new Error(r.status + ' ' + (await r.text()));
      console.log(await r.text());
    })" "${@:2}"
}

# 1. Without a database start-up fails, and its only line names the variable.
start neither --network none "$image"
within 30 exited "$server" || fail "the server without a database did not exit within 30 s"
code=$(docker inspect -f '{{.State.ExitCode}}' "$server")
[ "$code" != 0 ] || fail "the server without a database exited with status 0"
neither='Set DATABASE_URL to the Postgres database that keeps the saved tasks'
docker logs "$server" 2>/dev/null | jq -e --slurp --arg error "$neither" \
  '. == [{level: "error", msg: "start-up failed", error: $error}]' >/dev/null ||
  fail "the server without a database did not log only the start-up failure naming DATABASE_URL"
pass "the default command without DATABASE_URL exits with status $code and the start-up message"

# 2. A Postgres 19 server on a network of this run's own, which only the database and the servers join.
network net
net="$prefix-net"
password=$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')
start db --network "$net" --network-alias db -e POSTGRES_PASSWORD="$password" "$postgres"
database=$server
# Over TCP, because the image's first-start setup runs a temporary server on the Unix socket only.
within 120 docker exec "$database" pg_isready --host 127.0.0.1 --username postgres ||
  fail "Postgres did not accept connections within 120 s"
key=$(head -c 32 /dev/urandom | base64)
serving=(--network "$net" -e DATABASE_URL="postgres://postgres:$password@db:5432/postgres" -e QUASIT_ENCRYPTION_KEY="$key")

# 3. On an empty database the default command gets ready, says so as JSON, and answers on both ports.
start first "${serving[@]}" -p 127.0.0.1::8080 "$image"
first=$server
wait_healthy "$first" 60
ready "$first" '. == {level: "info", msg: "ready", runs: "running", healthPort: 8080, apiPort: 8081, asksForToken: false}' \
  >/dev/null || fail "the first line is not the ready line as JSON with both ports"
address=$(docker port "$first" 8080/tcp | awk 'NR == 1')
status=$(curl -sS --max-time 5 -o "$tmp/healthz" -w '%{http_code}' "http://$address/healthz") ||
  fail "GET /healthz through $address got no answer"
[ "$status" = 200 ] || fail "GET /healthz answered status $status, not 200"
printf 'ok\n' | cmp -s - "$tmp/healthz" || fail "GET /healthz answered '$(cat "$tmp/healthz")', not exactly ok and a newline"
# The API's listener serves the web page, with its policy, from the image's build of it.
page=$(docker exec "$first" node -e "fetch('http://127.0.0.1:8081/ui/').then(async r => console.log(r.status,
  r.headers.get('content-security-policy'), (await r.text()).includes('<div id=\"root\">')))")
[ "$page" = "200 default-src 'self'; style-src 'self' 'unsafe-inline' true" ] || fail "GET /ui/ answered '$page', not the page with its policy"
pass "on Postgres the default command is ready and healthy, /healthz answers on $address and /ui/ serves the page"

# 4. The server runs as an unprivileged user and is PID 1 itself.
uid=$(docker exec "$first" id -u)
[ "$uid" != 0 ] || fail "the server runs as root"
pid1=$(docker exec "$first" sh -c 'tr "\0" " " </proc/1/cmdline')
case "$pid1" in "node /app/dist/main.js serve "*) ;; *) fail "PID 1 is '$pid1', not node running the server" ;; esac
pass "the server runs as uid $uid and PID 1 is node"

# 5. A task that is saved through the API is checked, which the checker of the image does in a process
#    of its own.
task_id=$(docker exec "$first" node -p 'crypto.randomUUID()')
workspace=$(api "$first" /v2/workspace) || fail "GET /v2/workspace failed inside the container"
save=$(echo "$workspace" | jq -c --arg id "$task_id" '(.heads | {installationId, restoreEpoch, draftSeq, codeSeq}) +
  {requestId: (.requestWindow + ".smoke"), versions: [], edits: [{op: "createTask", taskId: $id, name: "echo", driver: "typescript",
  description: "Echo", inputSchemaText: "{\"type\":\"object\"}", outputSchemaText: "{\"type\":\"object\"}",
  source: "export default (input: object) => ({ ...input });\n"}]}')
api "$first" /v2/draft/saves "$save" >/dev/null || fail "the API did not save the task"
checked() {
  api "$1" /v2/draft/check | jq -e --arg id "$task_id" \
    '.pending == null and (.last.report.tasks | map({taskId, verdict}) == [{taskId: $id, verdict: "valid"}])'
}
within 60 checked "$first" || fail "the saved task was not found valid within 60 s: $(api "$first" /v2/draft/check)"
pass "a task saved through the API was checked and found valid"

# 6. The API refuses connections on the container's address on this run's network, while it answers on
#    127.0.0.1. Inspect fails when the container is not on the network.
own=$(docker inspect -f "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "$first") ||
  fail "could not read the address of $first on $net"
[[ "$own" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "the address of $first on $net is '$own', not IPv4"
outcome=$(docker exec "$first" node -e "fetch('http://$own:8081/v2/workspace', { signal: AbortSignal.timeout(5000) })
  .then(r => console.log('status ' + r.status), e => console.log(e.cause?.code ?? e.name))") ||
  fail "could not request the API on $own inside the container"
[ "$outcome" = ECONNREFUSED ] || fail "GET /v2/workspace on $own:8081 gave '$outcome', not a refused connection"
pass "the API refuses connections on $own:8081"

# 7. A second server on the same database is refused while the first runs, and the first goes on.
start second "${serving[@]}" "$image"
within 30 exited "$server" || fail "the second server on the database did not exit within 30 s"
code=$(docker inspect -f '{{.State.ExitCode}}' "$server")
[ "$code" != 0 ] || fail "the second server on the database exited with status 0"
docker logs "$server" 2>/dev/null | jq -e --slurp \
  '. == [{level: "error", msg: "start-up failed", error: "Another server is using the database"}]' \
  >/dev/null || fail "the second server did not log only the lock refusal"
docker logs "$server" 2>&1 | grep -F "$password" >/dev/null && fail "the second server's output quotes the database password"
[ "$(docker inspect -f '{{.State.Running}}' "$first")" = true ] || fail "the first server stopped"
pass "a second server on the database exited with status $code, refused by the lock, and the first still runs"

# 8. docker stop delivers SIGTERM to the server, which drains and exits 0 well inside the timeout.
began=$SECONDS
docker stop -t 30 "$first" >/dev/null
took=$((SECONDS - began))
[ "$took" -lt 10 ] || fail "docker stop took $took s of its 30 s timeout"
code=$(docker inspect -f '{{.State.ExitCode}}' "$first")
[ "$code" = 0 ] || fail "the server exited with status $code after docker stop"
logged "$first" '.msg == "stopping" and .signal == "SIGTERM"' >/dev/null || fail "no stopping line for SIGTERM"
logged "$first" '.msg == "stopped"' >/dev/null || fail "no stopped line"
pass "docker stop ended the server with status 0 in $took s, after stopping and stopped lines"

# 9. The next server has the task. It runs with a read-only root filesystem, no writable /tmp and no
#    writable mount but /credentials. A fresh named volume takes /credentials as node with mode 700,
#    and the server starts with it empty. A file that is put where QUASIT_AUTH_PATH names it, as the
#    README says, keeps its owner and mode, and stays readable and writable, in the next containers.
credentials="$prefix-credentials"
volume credentials
modes=$(docker run --rm --network none -v "$credentials:/credentials" --entrypoint stat "$image" -c '%n %U %a' \
  /credentials)
[ "$modes" = "/credentials node 700" ] || fail "a fresh volume is '$modes', not owned by node with mode 700"
start restarted --read-only "${serving[@]}" -v "$credentials:/credentials" "$image"
wait_healthy "$server" 60
checked "$server" >/dev/null || fail "the restarted server does not have the saved task and its check"
auth=$(docker exec "$server" printenv QUASIT_AUTH_PATH)
[ "$auth" = /credentials/auth.json ] || fail "QUASIT_AUTH_PATH is '$auth', not /credentials/auth.json"
docker stop -t 30 "$server" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$server")" = 0 ] || fail "the read-only server did not exit with 0"
docker run --rm --network none -v "$credentials:/credentials" --entrypoint sh "$image" -c \
  'umask 077 && printf "{}\n" >"$QUASIT_AUTH_PATH"' || fail "could not put a file at $auth"
check_credentials='stat -c "%u %a" "$QUASIT_AUTH_PATH" && cat "$QUASIT_AUTH_PATH" >/dev/null && printf "{}\n" >"$QUASIT_AUTH_PATH"'
for container in second third; do
  owner=$(docker run --rm --network none -v "$credentials:/credentials" --entrypoint sh "$image" -c \
    "$check_credentials" 2>&1) || fail "the $container container could not read and write \$QUASIT_AUTH_PATH: $owner"
  [ "$owner" = "1000 600" ] || fail "in the $container container the credential file is '$owner', not '1000 600'"
done
pass "a read-only server has the saved task, and its credential file on a fresh volume kept uid 1000 and mode 600"

# 10. The image holds no PGlite, which only the database tests use.
found=$(docker run --rm --network none --entrypoint sh "$image" -c 'find /app -iname "*pglite*" | head -n 5')
[ -z "$found" ] || fail "the image holds PGlite: $found"
pass "no path under /app matches pglite"
