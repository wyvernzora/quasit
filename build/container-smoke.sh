#!/usr/bin/env bash
# Smoke-test the server image: build/container-smoke.sh <image>
#
# Needs docker, curl and jq. Pulls the pinned Postgres image. Uses no model provider. The server
# containers have no network, or only a network this run creates for its database. Every container,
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
# GET a path of the API from inside the container, which is the only place its loopback port is
# reachable from, and print the JSON body.
api() {
  docker exec "$1" node -e \
    "fetch('http://127.0.0.1:8081$2').then(r => r.ok ? r.text() : Promise.reject(r.status)).then(console.log)"
}

# A workspace directory that the container's node user (uid 1000) can read whatever the host user.
workspace() {
  mkdir -p "$tmp/$1/tasks"
  echo "$tmp/$1"
}
chmod 755 "$tmp"

# 1. With --memory, no network and an empty workspace mounted read-only, the ready line is JSON with
#    "history":"memory", the container becomes healthy and /healthz answers exactly ok.
empty=$(workspace empty)
chmod -R a+rX "$empty"
start memory --network none -v "$empty:/workspace:ro" "$image" \
  serve --workspace /workspace --memory --health-port 8080 --api-port 8081
wait_healthy "$server" 60
ready "$server" '.level == "info" and .msg == "ready" and .workspace == "/workspace" and .tasks == 0 and
  .history == "memory" and .healthPort == 8080 and .apiPort == 8081' >/dev/null ||
  fail "the first line is not the ready line as JSON with history memory and both ports"
body=$(docker exec "$server" node -e \
  "fetch('http://127.0.0.1:8080/healthz').then(r => r.text()).then(t => process.stdout.write(JSON.stringify(t)))")
[ "$body" = '"ok\n"' ] || fail "GET /healthz answered $body, not exactly ok and a newline"
pass "with --memory and no network the server is ready with history memory, healthy, and /healthz answers ok"
# The API's listener serves the web page, with its policy, from the image's build of it.
page=$(docker exec "$server" node -e "fetch('http://127.0.0.1:8081/ui/').then(async r => console.log(r.status,
  r.headers.get('content-security-policy'), (await r.text()).includes('<div id=\"root\">')))")
[ "$page" = "200 default-src 'self'; style-src 'self' 'unsafe-inline' true" ] || fail "GET /ui/ answered '$page', not the page with its policy"
pass "the API serves the web page at /ui/ with its content security policy"
# The API names the server's version, which the image reads from its deployed package.json.
version=$(api "$server" /server) || fail "GET /server failed inside the container"
echo "$version" | jq -e --arg v "$(jq -r .version "$(dirname "$0")/../packages/server/package.json")" '. == {version: $v}' >/dev/null ||
  fail "GET /server answered $version, not the server package's version"
pass "GET /server answers the server package's version"

# 2. The server runs as an unprivileged user and is PID 1 itself.
uid=$(docker exec "$server" id -u)
[ "$uid" != 0 ] || fail "the server runs as root"
pid1=$(docker exec "$server" sh -c 'tr "\0" " " </proc/1/cmdline')
case "$pid1" in "node /app/dist/main.js serve "*) ;; *) fail "PID 1 is '$pid1', not node running the server" ;; esac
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

# 4. The default command names no store, so with neither DATABASE_URL nor --memory start-up fails.
start neither --network none -v "$empty:/workspace:ro" "$image"
within 30 exited "$server" || fail "the server without a store did not exit within 30 s"
code=$(docker inspect -f '{{.State.ExitCode}}' "$server")
[ "$code" != 0 ] || fail "the server without a store exited with status 0"
neither='Set DATABASE_URL to keep run history in Postgres, or pass --memory to keep it in memory until the server stops'
docker logs "$server" 2>/dev/null | jq -e --slurp --arg error "$neither" \
  '. == [{level: "error", msg: "start-up failed", workspace: "/workspace", error: $error}]' >/dev/null ||
  fail "the server without a store did not log only the start-up failure naming both options"
pass "the default command without DATABASE_URL exits with status $code and the start-up message"

# 5. A Postgres 19 server on a network of this run's own, which only the database and the servers join.
network net
net="$prefix-net"
password=$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')
start db --network "$net" --network-alias db -e POSTGRES_PASSWORD="$password" "$postgres"
database=$server
# Over TCP, because the image's first-start setup runs a temporary server on the Unix socket only.
within 120 docker exec "$database" pg_isready --host 127.0.0.1 --username postgres ||
  fail "Postgres did not accept connections within 120 s"
url="postgres://postgres:$password@db:5432/postgres"

# 6. A workflow set through PUT /settings polls a TypeScript source every second and starts a
#    TypeScript task, with the workspace read-only, history in the database and the health port
#    published. The run reads back through the API from inside the container.
polled=$(workspace polled)
items='{ type: object, properties: { items: { type: array } }, required: [items] }'
mkdir -p "$polled/tasks/claim" "$polled/tasks/flow"
printf 'description: Claim one item\ndriver: typescript\ninput: { type: object }\noutput: %s\n' "$items" \
  >"$polled/tasks/claim/task.yaml"
echo 'export default () => ({ items: [1] });' >"$polled/tasks/claim/task.ts"
printf 'description: Count the items\ndriver: typescript\ninput: %s\noutput: { type: object }\n' "$items" \
  >"$polled/tasks/flow/task.yaml"
echo 'export default (input: { items: unknown[] }) => ({ count: input.items.length });' >"$polled/tasks/flow/task.ts"
chmod -R a+rX "$polled"
chmod -R a-w "$polled"
start first --network "$net" -p 127.0.0.1::8080 -e DATABASE_URL="$url" -v "$polled:/workspace:ro" "$image"
first=$server
wait_healthy "$first" 60
ready "$first" '.msg == "ready" and .history == "postgres" and .workflows == 0' >/dev/null ||
  fail "the ready line does not say history postgres and no workflows"
# The database is new, so the stored settings are at version 0, and the workflow gets its ID from
# the server.
settings='{"version":0,"settings":{"workflows":[{"name":"flow","task":"flow","trigger":{"source":"claim","every":1},"enabled":true}]}}'
stored=$(docker exec "$first" node -e "fetch('http://127.0.0.1:8081/settings', { method: 'PUT',
  headers: { 'content-type': 'application/json' }, body: process.argv[1] }).then(async r => console.log(r.status, await r.text()))" \
  "$settings") || fail "PUT /settings failed inside the container"
[[ "$stored" == "200 "* ]] && echo "${stored#200 }" | jq -e \
  '.version == 1 and .problems == [] and (.settings.workflows | length == 1 and .[0].enabled)' >/dev/null ||
  fail "PUT /settings answered $stored, not the stored workflow without problems"
within 30 logged "$first" '.msg == "run finished" and .outcome == "succeeded"' ||
  fail "no run finished with outcome succeeded within 30 s"
run_id=$(docker logs "$first" 2>/dev/null | jq -r --slurp \
  'map(select(.msg == "run finished" and .outcome == "succeeded"))[0].runId')
read=$(api "$first" "/runs/$run_id") || fail "GET /runs/$run_id failed inside the container"
echo "$read" | jq -e --arg id "$run_id" '.run.runId == $id and .run.task == "flow" and .run.status == "succeeded"
  and .run.endedAt >= .run.startedAt and .run.origin == "trigger"' >/dev/null || fail "GET /runs/$run_id answered $read"
address=$(docker port "$first" 8080/tcp | awk 'NR == 1')
status=$(curl -sS --max-time 5 -o "$tmp/healthz" -w '%{http_code}' "http://$address/healthz") ||
  fail "GET /healthz through $address got no answer"
[ "$status" = 200 ] || fail "GET /healthz answered status $status, not 200"
printf 'ok\n' | cmp -s - "$tmp/healthz" || fail "GET /healthz answered '$(cat "$tmp/healthz")', not exactly ok and a newline"
pass "on Postgres the workflow set through the API ran as $run_id, which the API reads back with its end time and its trigger origin, and /healthz answers on $address"
# The workflow ticks once more when asked. A tick of its own can be in flight, which refuses the
# request as running, so it is asked again until a run starts.
workflow_id=$(echo "${stored#200 }" | jq -r '.settings.workflows[0].id')
run_once() {
  local answer
  answer=$(docker exec "$first" node -e "fetch('http://127.0.0.1:8081/workflows/' + process.argv[1] + '/run', {
    method: 'POST', headers: { 'content-type': 'application/json' } }).then(async r => console.log(r.status, await r.text()))" \
    "$workflow_id") || return 1
  [[ "$answer" == "202 "* ]] && echo "${answer#202 }" >"$tmp/run-once"
}
within 30 run_once || fail "POST /workflows/$workflow_id/run started no run within 30 s"
requested=$(jq -r .runId "$tmp/run-once")
listed=$(api "$first" "/runs?workflow=$workflow_id&origin=request") || fail "GET /runs of the workflow's requests failed"
echo "$listed" | jq -e --arg id "$requested" '[.runs[].runId] == [$id]' >/dev/null ||
  fail "GET /runs?workflow=$workflow_id&origin=request answered $listed, not run $requested alone"
pass "POST /workflows/<id>/run started run $requested, which GET /runs lists as the workflow's request"
# The run is counted on /metrics, which shares the health port, under its task name and outcome,
# and the exposition does not quote the run's ID. The sample must be exactly that series and one
# positive integer, with no timestamp, so that NaN or a value of 0 never passes.
status=$(curl -sS --max-time 5 -o "$tmp/metrics" -w '%{http_code}' "http://$address/metrics") ||
  fail "GET /metrics through $address got no answer"
[ "$status" = 200 ] || fail "GET /metrics answered status $status, not 200"
awk '/^quasit_runs_total\{task="flow",outcome="succeeded"\} [1-9][0-9]*$/ { found = 1 } END { exit !found }' \
  "$tmp/metrics" || fail "GET /metrics counts no succeeded run of flow: $(grep quasit_runs_total "$tmp/metrics")"
grep -F "$run_id" "$tmp/metrics" >/dev/null && fail "GET /metrics quotes the run ID $run_id"
pass "/metrics on $address counts the succeeded runs of flow and quotes no run ID"
# The API refuses connections on the container's address on this run's network, while the same
# request to 127.0.0.1 is answered. Inspect fails when the container is not on the network.
own=$(docker inspect -f "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "$first") ||
  fail "could not read the address of $first on $net"
[[ "$own" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "the address of $first on $net is '$own', not IPv4"
outcome=$(docker exec "$first" node -e "fetch('http://$own:8081/runs', { signal: AbortSignal.timeout(5000) })
  .then(r => console.log('status ' + r.status), e => console.log(e.cause?.code ?? e.name))") ||
  fail "could not request the API on $own inside the container"
[ "$outcome" = ECONNREFUSED ] || fail "GET /runs on $own:8081 gave '$outcome', not a refused connection"
api "$first" "/runs" >/dev/null || fail "GET /runs on 127.0.0.1:8081 failed inside the container"
pass "the API refuses connections on $own:8081 and answers on 127.0.0.1:8081"

# 7. A second server on the same database is refused while the first runs, and the first goes on.
start second --network "$net" -e DATABASE_URL="$url" -v "$polled:/workspace:ro" "$image"
within 30 exited "$server" || fail "the second server on the database did not exit within 30 s"
code=$(docker inspect -f '{{.State.ExitCode}}' "$server")
[ "$code" != 0 ] || fail "the second server on the database exited with status 0"
docker logs "$server" 2>/dev/null | jq -e --slurp \
  '. == [{level: "error", msg: "start-up failed", workspace: "/workspace", error: "Another server is using the database"}]' \
  >/dev/null || fail "the second server did not log only the lock refusal"
docker logs "$server" 2>&1 | grep -F "$password" >/dev/null && fail "the second server's output quotes the database password"
[ "$(docker inspect -f '{{.State.Running}}' "$first")" = true ] || fail "the first server stopped"
pass "a second server on the database exited with status $code, refused by the lock, and the first still runs"

# 8. Fresh named volumes take /credentials as node with mode 700. With an empty credentials volume the
#    server starts. A file that is put where QUASIT_AUTH_PATH names it, as the README says, keeps its
#    owner and mode, and stays readable and writable, in the next containers.
credentials="$prefix-credentials"
volume credentials
modes=$(docker run --rm --network none -v "$credentials:/credentials" --entrypoint stat "$image" -c '%n %U %a' \
  /credentials)
[ "$modes" = "/credentials node 700" ] || fail "a fresh volume is '$modes', not owned by node with mode 700"
start credentials --network none -v "$empty:/workspace:ro" -v "$credentials:/credentials" "$image" \
  serve --workspace /workspace --memory --health-port 8080
wait_healthy "$server" 30
auth=$(docker exec "$server" printenv QUASIT_AUTH_PATH)
[ "$auth" = /credentials/auth.json ] || fail "QUASIT_AUTH_PATH is '$auth', not /credentials/auth.json"
docker stop -t 30 "$server" >/dev/null
docker run --rm --network none -v "$credentials:/credentials" --entrypoint sh "$image" -c \
  'umask 077 && printf "{}\n" >"$QUASIT_AUTH_PATH"' || fail "could not put a file at $auth"
check_credentials='stat -c "%u %a" "$QUASIT_AUTH_PATH" && cat "$QUASIT_AUTH_PATH" >/dev/null && printf "{}\n" >"$QUASIT_AUTH_PATH"'
for container in second third; do
  owner=$(docker run --rm --network none -v "$credentials:/credentials" --entrypoint sh "$image" -c \
    "$check_credentials" 2>&1) || fail "the $container container could not read and write \$QUASIT_AUTH_PATH: $owner"
  [ "$owner" = "1000 600" ] || fail "in the $container container the credential file is '$owner', not '1000 600'"
done
pass "a fresh volume is node's with mode 700, a server starts with it empty, and $auth kept uid 1000 and mode 600"

# 9. Once the first server has stopped, a new one on the same database lists its run. It runs with a
#    read-only root filesystem, no writable /tmp and no writable mount but /credentials, and runs
#    the workflow the database keeps without its being set again.
docker stop -t 30 "$first" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$first")" = 0 ] || fail "the first server did not exit with 0"
start restarted --read-only --network "$net" -e DATABASE_URL="$url" -v "$polled:/workspace:ro" \
  -v "$credentials:/credentials" "$image"
wait_healthy "$server" 60
ready "$server" '.msg == "ready" and .history == "postgres" and .workflows == 1' >/dev/null ||
  fail "the restarted server's ready line does not say history postgres and one workflow"
within 30 logged "$server" '.msg == "run finished" and .outcome == "succeeded"' ||
  fail "no run finished with outcome succeeded within 30 s on a read-only root filesystem"
listed=$(api "$server" "/runs?limit=500") || fail "GET /runs failed inside the restarted container"
echo "$listed" | jq -e --arg id "$run_id" 'any(.runs[]; .runId == $id and .status == "succeeded" and .origin == "trigger")' \
  >/dev/null || fail "the restarted server does not list run $run_id as succeeded, started by a trigger"
docker stop -t 30 "$server" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$server")" = 0 ] || fail "the read-only server did not exit with 0"
pass "after a restart on the database, a read-only server lists run $run_id and runs the stored workflow"

# 10. The image holds no PGlite, which only the database tests use, and no /state directory.
found=$(docker run --rm --network none --entrypoint sh "$image" -c 'find /app -iname "*pglite*" | head -n 5')
[ -z "$found" ] || fail "the image holds PGlite: $found"
docker run --rm --network none --entrypoint sh "$image" -c 'test ! -e /state' || fail "the image has /state"
pass "no path under /app matches pglite and /state does not exist"

# 11. A server with --ref and --publish, on a read-only root filesystem with a tmpfs at /tmp, owns a
#     repository it can write. GET /commit reads the subject and date of the commit the image's git
#     made, the draft it publishes becomes the deployed commit and is then clean with the publish
#     recorded, a run started afterwards records it, and the branch names it with the publisher of
#     the settings as author.
#     This runs the image's own git, which may be older than the one the tests run.
repository="$prefix-repository"
volume repository
docker run --rm --network none --user 0 -v "$repository:/repository" --entrypoint chown "$image" node:node /repository \
  >/dev/null || fail "could not hand the repository volume to node"
echo_yaml='description: Echo\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n'
docker run --rm --network none -v "$repository:/repository" -e echo_yaml="$echo_yaml" --entrypoint sh "$image" -c '
  set -e
  git init -q /repository
  git -C /repository symbolic-ref HEAD refs/heads/main
  mkdir -p /repository/tasks/echo
  printf "$echo_yaml" >/repository/tasks/echo/task.yaml
  echo "export default (input: object) => ({ ...input, from: \"first\" });" >/repository/tasks/echo/task.ts
  git -C /repository add -A
  git -C /repository -c user.name=Fixture -c user.email=fixture@example.invalid commit -q -m First
' >/dev/null 2>&1 || fail "could not create the repository with the image's git"
start publish --read-only --tmpfs /tmp --network none -v "$repository:/repository" "$image" \
  serve --workspace /repository --ref main --publish --memory --health-port 8080 --api-port 8081
wait_healthy "$server" 60
# One request with a JSON body from inside the container, printing its status and body.
send() {
  docker exec "$1" node -e "fetch('http://127.0.0.1:8081' + process.argv[2], { method: process.argv[1],
    headers: { 'content-type': 'application/json' }, body: process.argv[3] })
    .then(async r => console.log(r.status, await r.text()))" "$2" "$3" "$4"
}
before=$(api "$server" /commit | jq -r .commit) || fail "GET /commit failed before the publish"
api "$server" /commit | jq -e '.message == "First" and (.committedAt | type) == "number"' >/dev/null ||
  fail "GET /commit does not give the subject and date of the commit the image's git made"
publisher='{"version":0,"settings":{"server":{"publisher":{"name":"Smoke Publisher","email":"smoke@example.invalid"}}}}'
[[ "$(send "$server" PUT /settings "$publisher")" == "200 "* ]] || fail "PUT /settings did not store the publisher"
draft='{"version":0,"overlay":{"tasks/echo/task.ts":"export default (input: object) => ({ ...input, from: \"second\" });\n"}}'
stored=$(send "$server" PUT /draft "$draft")
[[ "$stored" == "200 "* ]] || fail "PUT /draft answered $stored"
version=$(echo "${stored#200 }" | jq -r .version)
published=$(send "$server" POST /draft/publish "{\"version\":$version,\"message\":\"Say second\"}")
[[ "$published" == "200 "* ]] || fail "POST /draft/publish answered $published"
commit=$(echo "${published#200 }" | jq -r --arg before "$before" 'select(.previous == $before) | .commit')
[[ "$commit" =~ ^[0-9a-f]{40}$ && "$commit" != "$before" ]] || fail "the publish answered $published"
[ "$(api "$server" /commit | jq -r .commit)" = "$commit" ] || fail "GET /commit does not name the published commit"
api "$server" /draft | jq -e --arg commit "$commit" --argjson version "$version" \
  '.overlay == {} and .published == { commit: $commit, version: $version }' >/dev/null ||
  fail "GET /draft is not clean with the publish recorded"
started=$(send "$server" POST /runs '{"task":"echo","input":{}}')
run_id=$(echo "${started#* }" | jq -r .runId)
within 30 logged "$server" ".msg == \"run finished\" and .runId == \"$run_id\"" || fail "run $run_id did not finish"
api "$server" "/runs/$run_id" | jq -e --arg commit "$commit" '.run.commit == $commit and .run.status == "succeeded"' \
  >/dev/null || fail "run $run_id does not record the published commit"
named=$(docker exec "$server" git -C /repository log -1 --format='%H %an <%ae>' refs/heads/main) ||
  fail "could not read the branch in the container"
[ "$named" = "$commit Smoke Publisher <smoke@example.invalid>" ] || fail "the branch names '$named'"
pass "the image's git published $commit, which runs record and main names with the publisher as author"

# 12. On its own database, with a key generated for this run, a secret set through the API is kept
#     sealed, and a connection that names it sends it as its header to a server inside the container,
#     with no restart. The value is made up, and no log line or answer quotes it.
docker exec "$database" createdb --host 127.0.0.1 --username postgres secrets >/dev/null ||
  fail "could not create the secrets database"
key=$(head -c 32 /dev/urandom | base64)
called=$(workspace called)
mkdir -p "$called/tasks/call"
printf 'description: Call the stub\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\ntools:\n  - alias: stub\n    target: stub/request\n' \
  >"$called/tasks/call/task.yaml"
echo "export default async (input, { tools }) => ({ status: (await tools.stub({ method: 'GET', path: '/x' })).status });" \
  >"$called/tasks/call/task.ts"
chmod -R a+rX "$called"
start secrets --network "$net" -e DATABASE_URL="postgres://postgres:$password@db:5432/secrets" \
  -e QUASIT_ENCRYPTION_KEY="$key" -v "$called:/workspace:ro" "$image"
wait_healthy "$server" 60
docker exec --detach "$server" node -e "require('node:http').createServer((request, response) => {
  require('node:fs').appendFileSync('/tmp/seen', request.headers['x-smoke-key'] + '\n');
  response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
}).listen(8090, '127.0.0.1')"
value='Bearer smoke-made-up-value'
[[ "$(send "$server" PUT /secrets/smoke-key "{\"value\":\"$value\"}")" == "204 "* ]] || fail "PUT /secrets/smoke-key was not answered 204"
api "$server" /secrets | jq -e '.enabled and (.secrets | map(.name) == ["smoke-key"])' >/dev/null ||
  fail "GET /secrets does not list smoke-key"
connection='{"version":0,"settings":{"connections":{"stub":{"driver":"http","baseUrl":"http://127.0.0.1:8090","auth":{"header":"X-Smoke-Key","secret":"smoke-key"}}}}}'
[[ "$(send "$server" PUT /settings "$connection")" == "200 "* ]] || fail "PUT /settings did not store the connection"
started=$(send "$server" POST /runs '{"task":"call","input":{}}')
run_id=$(echo "${started#* }" | jq -r .runId)
within 30 logged "$server" ".msg == \"run finished\" and .runId == \"$run_id\"" || fail "run $run_id did not finish"
trace=$(api "$server" "/runs/$run_id") || fail "GET /runs/$run_id failed"
echo "$trace" | jq -e '.run.status == "succeeded"' >/dev/null || fail "run $run_id did not succeed: $trace"
[ "$(docker exec "$server" cat /tmp/seen)" = "$value" ] || fail "the stub did not receive the secret as its header"
sealed=$(docker exec "$database" psql --host 127.0.0.1 --username postgres --dbname secrets -Atc \
  "SELECT name, value::jsonb ? 'ciphertext', position('smoke-made-up' in value) FROM quasit_secrets")
[ "$sealed" = "smoke-key|t|0" ] || fail "the stored row is '$sealed', not one sealed value"
{ docker logs "$server" 2>&1; echo "$trace"; api "$server" /secrets; api "$server" /settings; } |
  grep -F smoke-made-up >/dev/null && fail "a log line or answer quotes the secret"
pass "a secret set through the API is stored sealed and sent as the header of run $run_id, quoted nowhere"
