# @quasit/server

The long-lived host for one workspace. It holds one [engine](../core/README.md) for the whole process
instead of one per command, and it registers the task and connection drivers that every host uses.
[Workflows](#workflows) start runs on the engine it holds, and the [HTTP API](#http-api) starts runs
from outside the process and reads them back.

## Run the server

```sh
quasit serve --workspace <path> [--ref <name>] [--memory] [--settings <file>] [--overlays] [--publish] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]
quasit serve [--hold] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]
quasit list [--server <url>]
quasit check [--server <url>] [--workspace <dir>] [--types <dir>]
quasit run <task> [--server <url>] [--workspace <dir>] [--input <json> | --input-file <path>] ...
quasit test [<task>...] [--server <url>] [--workspace <dir>]
quasit settings export [--server <url>]
quasit settings apply <file> [--server <url>]
quasit publish --message <text> [--server <url>] [--workspace <dir>]
```

The package's `quasit` executable has these commands. `serve`, described here, runs the
server, for a workspace or, without `--workspace`, for the [tasks that are saved in a database](#serve-saved-tasks). `list`, `check`, `run`, `test`, `settings` and `publish` are the [client's](../client/README.md): `list` asks a running server's
[HTTP API](#http-api) for everything its workspace can call, `check` asks it to check its
workspace, `run` starts a [test run](#test-runs) and waits for it, `test` replays the saved
cases, `settings` exports or applies the [settings document](#settings) and `publish`
[publishes](#publish-a-draft) a checkout's changes, and none loads the server or the inference driver, which only `serve` imports. From a built checkout, run it
as `node packages/server/dist/main.js serve ...`. The server writes
nothing under its `--workspace` unless `--publish` lets it, so without it the workspace can be read-only. Without `--ref` it is a working tree, which the server
only reads. With `--ref` it is
a git repository and the server [runs a commit](#run-a-commit) of it. `--grace-seconds` is a whole
number of seconds, at most 2147423, and defaults to 25. `--health-port` turns on the [health check](#health-check) and `--api-port` the
[HTTP API](#http-api). `--overlays` lets a request to the API carry an overlay, changed task files
that the server loads in place of the workspace's for that request alone; without it a request that
carries one is refused before anything is loaded. `--publish` lets the
server keep a [draft](#drafts) of changed task files on its deployed commit and
[publish](#publish-a-draft) it as commits on its branch, so it needs `--ref`, and
`--ref` must then name a local branch, such as `main`, `refs/heads/main` or a `HEAD` that is on a
branch. The branch is resolved once, at start-up, which runs its commit when no deployed commit is
stored, and every later [pull](#pull-a-newer-commit) follows it: a `HEAD` or another symbolic ref
that then points at another branch changes nothing until the next start. A tag, an object name or a detached `HEAD` fails
start-up with `--publish moves a branch, and --ref "<name>" names none`, and a `--ref` that names
no commit fails as it does without `--publish`, with `Not a commit: "<name>": …`.
`--settings` stores a
[settings file](#settings) at start-up and needs `--memory`. No command, any other command, and for `serve` an unknown flag, a repeated
flag, a bad value, a value that starts with `--`, `--publish` without `--ref` or an option of the one kind of server beside one of the other
print the usage of `serve` to stderr and exit with status 2.

Run history, workflow state, [leases](#leases) and [key-value entries](#key-value-store) are kept in
one of two places, and the server writes no file for any of them:

- With `DATABASE_URL` set to a Postgres connection string, in that [database](#database). Workflow
  cursors, leases, key-value entries and run history survive a restart.
- With `--memory`, in memory. All are lost when the process ends, so this suits a dry run.

Give exactly one. Without either, or with `DATABASE_URL` empty and no `--memory`, start-up fails
with `Set DATABASE_URL to keep run history in Postgres, or pass --memory to keep it in memory until
the server stops`. With both it fails with `DATABASE_URL and --memory both choose where run history
is kept: give one`.

The command writes one JSON object per line to stdout. At start-up it prints
`{"level":"info","msg":"ready","workspace":"/abs/path","tasks":1,"workflows":0,"history":"memory"}`,
where `tasks` counts the tasks found at start-up, 0 for a [workspace that does not load](#a-workspace-that-does-not-load), `workflows` the enabled [workflows](#workflows) of the
[settings](#settings), broken ones included, and `history`
says where run history is kept: `postgres` or `memory`. With `--overlays` the line also carries
`"overlays":true`, and without it has no `overlays`, so overlays are off. With `--publish` it carries
`"publish":true` in the same way. With `--ref` the line also carries `ref`, as
given, and `commit`, the full object name of the [deployed commit](#deploying), or of the commit
start-up read when its files do not load. A start-up failure prints a
`{"level":"error","msg":"start-up failed",...}` line and exits with status 1. The line carries a
message only when Quasit wrote it, such as a field path in a
[settings file](#settings). A workflow that does not fit the tasks fails nothing: it is
[broken](#broken-workflows), and the server starts with the others. Nor do the workspace's
files: a workspace that does not load starts with no tasks. Any other failure, for example from the inference driver or the
filesystem, is named by its stage and its error code, such as `EACCES`. A message quotes no value
from the workspace files except names: the keys each format defines, connection names that pass
the name rule, task names and the secret name under `secret`, so never put a secret
where a name belongs. An unknown key or a connection name that breaks the rule is reported by the
path of the object that holds it, never by itself.

### A workspace that does not load

Start-up fails only for what the API could not repair: a wrong option, a `--settings` file
included, a workspace directory or git repository that cannot be opened, a ref that names no commit,
a deployed commit the repository does not hold, a database or a port that cannot be opened. It never
fails for what lies under the workspace. When the tasks do not load, because the catalog refuses a
file or a mount or task name is [taken](#mounted-tasks) by the server's own tools, or because a
file, a directory or a git object under the workspace cannot be read, such as `tasks/` or a task
file without permission or a missing or corrupt git object, the server goes on with no tasks. The workspace is
one unit, so one broken task leaves every task out. `GET /settings` and a successful `PUT /settings`
then list first in `problems`
`{ "path": "/workspace", "code": "workspace_invalid", "message": "<the refusal>" }`, where the message
is the catalog's: it names the file by its path from the workspace root, or at a commit as
`<first 12 characters of the commit>:<path>`, and can quote a key or a name from a file. When git
failed to read the repository, as for a missing or corrupt git object, the message is
`The repository could not be read` instead, with nothing of what git said. The server
logs one `{"level":"error","msg":"workspace broken","code":"workspace_invalid","message":...}` line
when the workspace stops loading, and none while it stays so. Over no tasks the rules of the settings
give the rest: every enabled workflow is [broken](#broken-workflows) and starts nothing, the
[failure task](#failure-notification) is broken and nothing is notified, and a run, a check or a
listing of the contracts or the files fails by itself with the catalog's refusal, while
[`GET /tasks`](#http-api) names each directory whose own task does not load beside the tasks that do. Over a repository git could not read, a run and
the contracts are refused as `400` `invalid`, and what reads the repository again (a check, the files,
the tasks, a task's history) is `503` `unavailable`. A settings write is weighed over no tasks too: an
enabled workflow or a failure task that is new or changed is refused as naming an unknown task, so is
a new or changed connection that cannot be used, and everything else is stored.

The tasks are loaded again wherever the settings are worked out over them. A server that runs a
commit loads them at start-up and at each [pull](#pull-a-newer-commit). A first start whose commit
does not load does not store it as the deployed commit, so the next start resolves the ref again; a
stored commit that stops loading stays stored. `POST /pull` loads what the ref names then, the same
commit included: one that loads is deployed with no restart, and one that does not is refused and
changes nothing. Over a working tree the tasks are read again for every run, so a run
works as soon as the files are right, and the settings are worked out again at the next settings
write that is checked against the tasks, stored or refused as `invalid`. A
tree that stops loading while the server runs is found at the next of these in the same way.

## Serve saved tasks

Without `--workspace`, `serve` opens a [server of saved tasks](#opening-of-a-server-of-saved-tasks): its tasks, settings
and runs are all in one database, and nothing of it is read from a directory. Give it a database of its own, which no
server of a workspace has used.

Make the key once, for as long as the database lives:

```sh
(umask 077 && set -C && openssl rand -base64 32 >quasit.key)
```

Each start is given that same key:

```sh
export DATABASE_URL=postgres://... QUASIT_ENCRYPTION_KEY="$(cat quasit.key)"
quasit serve --health-port 8080 --api-port 8081
```

- `DATABASE_URL` and `QUASIT_ENCRYPTION_KEY` are required. The [key](#secrets) is the base64 of 32 random bytes. Keep a
  copy of it apart from the database: without it no stored secret and no record of a run can be read again.
- `--hold` carries out no run, so that an operator can [look first](#while-the-runs-are-held).
- `--grace-seconds`, `--health-port` and `--api-port` are as with a workspace, and so is `QUASIT_AUTH_PATH`. Without
  `--api-port` nothing serves the API. Without `QUASIT_AUTH_PATH` nobody can
  [sign in to a provider](#sign-in-to-a-provider).
- The API's port has the [operations on saved tasks](#api-of-saved-tasks-and-cases), behind the
  [same two checks](#http-api). If the server asks for a [token](#behind-a-proxy-that-signs-who-asks), the check of that
  takes the place of the one of the `Host`. The other operations of the [HTTP API](#http-api), such as `/runs` and
  `/tasks`, are `404`.
- The [web page](#web-page) goes by these operations.
- There is no login. Whoever reaches the port may do everything, which is why it listens on `127.0.0.1` alone, unless
  the server is [behind a proxy](#behind-a-proxy-that-signs-who-asks) that lets people in.
- `/metrics` has the [metrics](#metrics) that begin with `quasit_inference_`, and no count of runs.

### Sign in to a provider

Open the web page, go to **Settings** and choose **Sign in** beside OpenAI Codex. The page shows a code and a link.
Open the link on any machine, sign in there and enter the code within 15 minutes. The server stores the credential in
the file at `QUASIT_AUTH_PATH`, and the next run uses it without a restart. Where a credential is there already, runs
go on with it until the new one is stored.

- The server asks OpenAI for the code and then whether it was entered, so it must reach `auth.openai.com`. No port of
  it has to be reached from outside.
- The path has to be absolute and its directory writable. Without `QUASIT_AUTH_PATH` the page says that nobody can sign
  in.
- **Signed in** says that a credential is stored. Whether the provider still takes it shows only in a run, so the page
  always offers to sign in again.
- **Not known** says that the server cannot tell. If the sign-in in the file is damaged, sign in again. If the file as a
  whole is, that starts it again, and the sign-ins of other providers in it are lost. If the server cannot read the file, correct its permissions or the disk.
  No sign-in replaces it.
- A sign-in that is not finished in the time of the code ends. Then begin again.
- A sign-in that fails, also because the file cannot be written, leaves the one before as it was.
- A sign-in that is under way is kept in memory. It ends when the server closes or restarts. Then begin again.
- **Sign out** removes the credential from the file. OpenAI is told nothing of it.

The other way is a file that is made elsewhere. Sign in on a host as the
[driver describes](../driver-inference/README.md#openai-codex-oauth), and put the file at `QUASIT_AUTH_PATH` with mode
`0600`. The server finds it without a restart. Use each such file in one place only, since a refresh rotates its tokens and
nothing locks the file. Mount its directory and not the file alone, since each change puts a new file in its place.

Three keys are derived from the one in the variable, by HKDF (RFC 5869) with SHA-256, no salt and a name for each use:
`quasit secrets 1` seals the values of secrets, `quasit receipts 1` authenticates commands and `quasit runs 1` seals what
runs are given, do and answer. The server does not notice at its start that a database was written with another key. It
says `ready`, and then `connection not built` with `secret_unreadable` for each connection with a secret. A run of the
other key that had not ended **fails for good** with `record_unreadable`, and one that had ended is answered
`500` with `damaged_run`. Start with `--hold` after a change of the variable: no run is taken up then, and those
lines and answers tell whether the key is the right one.

Both ports are bound first, so a port that is taken fails the start before the database is opened. Until all is open
they answer `503`, or `401` to a request of the API without the [token](#behind-a-proxy-that-signs-who-asks) that the
server asks for. Then the log has `{"level":"info","msg":"ready","runs":"running",...}` with `healthPort` and `apiPort`,
or with `"runs":"held"`. A start that fails prints one `start-up failed` line that names what could not be opened,
closes what it had opened and exits with 1.

The server can hold its runs without `--hold`, [most often](#held-runs) after two starts within 15 minutes that did not
stay up for 5, which a restart of the database under them brings about too. `/healthz` still answers `200` then. Only
`"runs":"held"` in the `ready` line and the `runs held` line with its `reason` tell it. If that is `failed_launches` and
no run is to blame, start once with `--hold`, stop, and start without it. [Held runs](#held-runs) says what else to do.

The first `SIGTERM` or `SIGINT` closes both ports and gives the runs the grace. The second ends the grace. A signal during
the start is acted on once the server is open. What is cut off is [taken up or marked](#evaluated-runs) by the next start.
The time in which the process has to end counts from the signal all the same, also if the start never comes to its end.

| Status | When                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------------ |
| 0      | Everything was closed                                                                                        |
| 1      | The start failed, a run did not stop, a part did not close, or the [lock](#one-server-per-database) was lost |
| 1      | The process was not done 60 seconds after the grace, the second signal or a start that failed                |
| 2      | The arguments were wrong                                                                                     |

With 1 the process ends at once, whatever still goes on in it, but for the 2 seconds at most that a slow reader of its
output has to take the last lines. A server that could not close everything keeps the lock
until then, so no other server has the database while a tool of this one still runs. A second signal while a run goes on
usually ends with 1, since that leaves the run no time to stop.

A supervisor must wait longer than the grace and those 60 seconds before it kills the process: 90 seconds with the
default grace of 25.

### Behind a proxy that signs who asks

[Pomerium](https://www.pomerium.com/docs/capabilities/getting-users-identity) lets people in and signs a short-lived JWT
for each request that it forwards, in the header `X-Pomerium-Jwt-Assertion`. Set `pass_identity_headers: true` on its
route to the server, and these three variables of the server:

| Variable              | Value                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `QUASIT_JWT_JWKS_URL` | Where the keys of the proxy are: `https://<route>/.well-known/pomerium/jwks.json`                  |
| `QUASIT_JWT_ISSUER`   | The `iss` of its tokens, which is the name of the route without a scheme, such as `quasit.example` |
| `QUASIT_JWT_AUDIENCE` | The `aud` of its tokens, which is that name too                                                    |

With all three, the port of the API and the page listens on every interface, and answers nothing without a valid token.
With none, it listens on loopback and everybody is `local`. With some of them, or one that is empty or has white space
around it, such as the line end of a file, the server does not start. Nor does it with a URL that has a user name or a
password, or that is not `https`, unless that is `http` to `127.0.0.1` or `[::1]`. A server with `--workspace` reads
none of the three and stays on loopback. The `ready` line has `asksForToken`.

- A request needs exactly one such header. Its token has to be signed by a key of the proxy, with `ES256`, `ES384`,
  `ES512`, `RS256` or `ML-DSA-44`, `-65` or `-87`, and has to have that `iss` and `aud`, an `exp`, an `iat` and a `sub`
  of at most 255 characters that is not `local`. Its times may be off by 30 seconds. No cookie and no `Authorization`
  counts.
- Without that the answer is `401` with `unauthenticated`, which does not say why. It is given before anything else is
  looked at, so also before the server is ready and for paths that there are not. What is refused while it is parsed as
  HTTP does not come that far, and has another status, such as `400`, `417` or `431`.
- **A person with many groups can be refused for the size of the token alone.** Pomerium puts all groups of a person into
  it, and a request with more than 16 KiB of headers is `431`, without a line in the log. Have Pomerium put fewer groups
  into the token then, or set `NODE_OPTIONS=--max-http-header-size=65536` for the server.
- The `sub` is who sent a command, and is stored with what the command did. Whoever the proxy lets in may do everything.
  What the server does by itself is done by `local`.
- The keys are kept for 10 minutes. A token with an unknown key has them read again, at most once in 30 seconds after
  they were had. A read takes at most 5 seconds and follows no redirect. While they are needed and cannot be had, the
  answer is `503` with `unavailable`, and the next request tries again.
- If a private CA signed the certificate of the proxy, name the file of that CA in `NODE_EXTRA_CA_CERTS`.
- **A token can be used again by whoever gets hold of it, until it expires.** Let only the proxy reach the port, as by a
  network policy.
- The `Host` header may be any, since a page whose name was made to resolve to the server has no token. That a `POST` has
  to be `application/json` [stays](#http-api): it keeps another site from sending a command through the proxy with the
  cookie of somebody who is logged in there.
- `/healthz` and `/metrics` are on a port of their own and ask for nothing.

The log has a line for the first token that is refused for a reason, and another once the reason is another one or after
a token was accepted. None has a token, a name or the value of a claim.

| Line in the log          | When                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `token refused`          | With the `code` of `jose` and the `claim` that it names, `token_missing`, `token_repeated`, or `token_unusable` for any other failure |
| `token keys unavailable` | The keys could not be read, with the code of the system, of TLS or of `jose` in `error`, if it has one                                |
| `token keys available`   | They were read again                                                                                                                  |

## Run a commit

With `--ref <name>`, `--workspace` names a git repository, bare or not, and the server runs exactly
what one commit holds, the [deployed commit](#deploying). The first start resolves `<name>`, a branch,
a tag or a full object name, to a commit, and every start reads every workspace file from the
deployed commit's object store: `tasks/` and
[`mounts.yaml`](#mounted-tasks) through the [catalog](../catalog/README.md#reading-a-commit). The working tree and the index are
never read, so a repository whose working tree is dirty, half deleted or absent, as in a bare
clone, gives the same server. The repository is read with the catalog's
[hardened `git` calls](../catalog/README.md#git-repositories), so the `git` executable must be on
`PATH`. Nothing contacts a remote. Without `--publish` the server never writes the repository; with
it, only a [publish](#publish-a-draft) does, writing objects and moving the branch.

Every start-up check applies to what was read from the commit
unchanged, with the same messages: mount names and task
names. A [failure task](#failure-notification) that names no task of the commit is broken, as it is
over a working tree.

Start-up fails, naming the cause, for a path that is not a git repository and a name that is not a
commit, as in `Not a commit: "main": ...`. A commit whose tasks do not load
[starts with none](#a-workspace-that-does-not-load), naming the file as
`<first 12 characters of the commit>:tasks/<path>`. A shallow repository fails with
`<path> is a shallow clone, and ancestry cannot be trusted in a shallow repository: the clone must be complete`,
so clone without `--depth` and do not fetch with it.

Every run then records the commit, which the run's trace and `GET /runs` [show](#http-api) as
`commit`, and the `ready` line carries `ref` and `commit`. A branch that moves changes nothing while
the server runs: runs started after the move still record and run the deployed commit.

## Deploying

With `--ref` the server remembers the commit it runs, the deployed commit, which a
[pull](#pull-a-newer-commit) moves, and with `--publish` a [publish](#publish-a-draft) too, in its
[key-value store](#key-value-store), under the key `commit` of the namespace `quasit/deployment`.
The key-value tools take only a namespace that matches their pattern, which has no `/`, so no task
can read or change this entry.

At start-up, a store without the entry deploys the commit that `--ref` names then, or with
`--publish` [the branch it names](#run-the-server), and, when its
files load, stores it as the last step of start-up, once the engine, the metrics, the listeners and the marking of unfinished
runs have succeeded. A start that fails before then stores nothing, so the next start resolves the
ref again, and a write that fails fails start-up. A store with the entry runs that commit, even when
the ref has moved since, so a restart never deploys a commit by accident. A stored commit that the repository
does not hold fails start-up with
`The deployed commit <first 12 characters> is not a commit in the repository`. With `--memory` the
store starts empty, so every start deploys the commit the ref names. With a [database](#database)
the entry survives a restart, and the server reads and writes it only on the connection that holds
its lock, not through the pool of the key-value store. A server that has lost that connection
therefore fails to write it with `unavailable`, and a write already sent dies with the connection,
so the entry never names a commit after another server has taken the lock.

### Pull a newer commit

`POST /pull` on the [HTTP API](#http-api) deploys what the ref names now, or with `--publish` what
the branch resolved at start-up names now, as the [API document](#api-document) describes the
answers and the refusals. The route exists only with
`--ref`; without it the path answers `404` `not_found`. It takes no input: send no body or `{}`,
which JSON's own whitespace may surround, as `application/json` like every `POST`. Anything else,
a body of only whitespace included, is answered `400` `invalid`. The server never
contacts a remote, so something else, such as the [sidecar](#run-a-commit-from-a-sidecar), keeps the
repository fetched. A pull holds the [workspace lock](#publish-a-draft) for as long as it runs, so
a pull asked for while a pull or a publish runs is refused at once as `409` `workspace_busy`, and
a write or a revert of the [draft](#drafts) is refused the same way. Pulls also run in one queue
with [settings writes](#settings), and a settings write asked for while a pull runs waits for it,
so neither is checked against a state the other is about to change.
From inside the container:

```sh
docker exec quasit node -e 'fetch("http://127.0.0.1:8081/pull", { method: "POST", headers: { "content-type": "application/json" } }).then(r => r.text()).then(console.log)'
```

The pull is a gate. It takes these steps in order, and a refusal at any of them leaves the server
exactly as it was:

1. It checks again that the repository is not shallow and resolves the ref. A ref that names the
   deployed commit is answered at once, with `changed: false`, unless that commit's files do not
   load.
2. It refuses a commit that does not descend from the deployed commit as `not_fast_forward`, so the
   deployed commit only moves forward. The step is skipped only while the deployed commit's files do
   not load and it is not stored, as after a first start on such a commit.
3. It loads the whole candidate as start-up would: its tasks and mounts,
   and the mount and task names, which must not take the name of a
   [working connection](#connections). A candidate that does not
   load is refused as `rejected`. So is a candidate that lacks the task a working
   [failure task](#failure-notification) names, with the reason
   `Unknown task at /settings/server/onFailure`, and one whose tasks would
   [break](#broken-workflows) an enabled workflow that works now, with a reason that names the
   workflow's ID and the rule, as in `Workflow <id>: Unknown task at /settings/workflows/0/task`. A
   failure task or a workflow that is already broken refuses nothing.
4. It stores the candidate as the deployed commit. A store that fails refuses the pull as
   `unavailable`, and nothing switches.
5. It switches while running. Runs that start from then on, whoever starts them, read the
   candidate's tasks and record its commit. A run in flight keeps the tasks it started with, its
   nested calls included, and finishes on its own commit. The failure task and the workflows are
   checked again against the candidate's tasks, so a broken failure task whose task the candidate
   adds is notified from then on, and a broken workflow that the candidate fixes starts, as at start-up. A
   workflow that was running goes on with its timer, its cursor and any poll in flight, and its next
   poll and run read the candidate's tasks.

A pull answers `200` with `{ "commit", "previous", "changed" }`: the deployed commit
now, the one before and whether the pull deployed a commit. A pull of a deployed commit whose files
did not load and now do answers `changed: true` with `previous` equal to `commit`. A refusal answers `{ "code" }`: `409` `not_fast_forward`, `409` `workspace_busy`, `422` `rejected` or `503`
`unavailable`, and `503` `closed` once shutdown has begun. Like every answer of the API it carries
no message. Each pull logs one line: `pulled` with `from`, `to` and the `tasks` and `workflows` it runs
now, or `pull refused` at `level: "error"` with `code`, `from`, `to` when it is known
and `reason`, a sentence that may name a file but never a secret or a value from
the connections. A refusal other than `closed` or `workspace_busy` is also [reported](#failure-notification) as
`pull refused`. A pull that was still reading the repository when shutdown began is refused as
`closed` once it resumes, whether its candidate passed the checks or not.

### Reset the deployed commit

To deploy what the ref names at the next start instead, for example after the branch's history was
rewritten on purpose or after `--ref` was pointed at another branch, stop the server, delete the
entry and start it:

```sql
DELETE FROM quasit_kv WHERE namespace = 'quasit/deployment';
```

## Run in a container

The `Dockerfile` at the repository root builds an image of this package with only its production
dependencies. The image runs `quasit serve` as the unprivileged `node` user, with `node` itself as
PID 1, so `SIGTERM` from the container runtime reaches the server. It has no package manager. To
[run a commit](#run-a-commit) it holds the `git` executable from Debian's package, copied without
the package's helper programs, and no `ssh` client, so git has no HTTP or SSH transport. The server
gives it no remote and forbids it every transport.

CI publishes the image of the last commit of each push to `main`, once it has passed, as
`ghcr.io/wyvernzora/quasit:<commit>` with the whole hash, for `linux/amd64`. A newer push stops the run of the one
before it, whose image can then be missing. The summary of the run has the digest to pin.

To build one yourself:

```sh
docker build --tag example/quasit-server .
docker volume create quasit-credentials
docker run --detach --name quasit --stop-timeout 35 --read-only --tmpfs /tmp \
  --volume "$PWD/my-workspace:/workspace:ro" \
  --volume quasit-credentials:/credentials \
  --publish 127.0.0.1:8080:8080 \
  --env DATABASE_URL --env QUASIT_ENCRYPTION_KEY \
  example/quasit-server
```

The default command is `serve --workspace /workspace --health-port 8080 --api-port 8081`. It sets
neither storage option, so pass `DATABASE_URL` with `--env`, or give a command that adds
`--memory`. The database must be reachable from the container, for example on a Docker network
that both containers join. It needs two mounts:

| Mount          | Holds                                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| `/workspace`   | The workspace, with its `tasks/` directory. The server only reads it unless it publishes, so mount it `ro` |
| `/credentials` | The provider credential file `auth.json`, which the server replaces at each refresh                        |

To [serve saved tasks](#serve-saved-tasks), replace the command and leave out the mount of `/workspace`. The stop timeout
has to be longer than the grace and 60 seconds, so 90 with the default grace in place of 35:

```sh
docker run --detach --name quasit --stop-timeout 90 --read-only --tmpfs /tmp \
  --volume quasit-credentials:/credentials \
  --publish 127.0.0.1:8080:8080 \
  --env DATABASE_URL --env QUASIT_ENCRYPTION_KEY \
  example/quasit-server serve --health-port 8080 --api-port 8081
```

A new named volume takes the owner and mode of the image's directory, `node` and `0700`.

A server that [publishes](#publish-a-draft) writes its repository, so mount it read-write and owned
by `node`. The catalog builds each commit's tree in a temporary index under the temporary directory,
so with `--read-only` keep the tmpfs at `/tmp`: that is where it goes.

The API listens on the container's loopback interface only, so publishing port 8081 does not reach
it. Call it from inside the container, which has `node` but no `curl`, or from a container that
shares its network namespace with `--network container:quasit`:

```sh
docker exec quasit node -e 'fetch("http://127.0.0.1:8081/runs").then(r => r.text()).then(console.log)'
```

Set the [secrets](#secrets) that the [connections](#connections) name through the API once the server
runs. Pass a provider's API key, such as `OPENAI_API_KEY`, with `--env` or `--env-file`. `QUASIT_AUTH_PATH`
is set to `/credentials/auth.json`. For OpenAI Codex, a server of saved tasks lets one
[sign in on its web page](#sign-in-to-a-provider). The other way is to sign in on a host as the
[driver describes](../driver-inference/README.md#openai-codex-oauth) and to copy the file into the
volume, where it belongs to `node` with mode `0600`:

```sh
docker run --rm --interactive --volume quasit-credentials:/credentials --entrypoint sh \
  example/quasit-server -c 'umask 077 && cat >"$QUASIT_AUTH_PATH"' <"$auth_dir/auth.json"
```

Refreshing rotates the tokens in that copy, so use it in one place only. Without the file the server
still starts, and the first sign-in creates it, owned by `node` with mode `0600`. Each change puts a
new file in its place, so the credentials directory must be writable. A file that is damaged or that
the server cannot read does not stop start-up either, but until it is repaired every run that asks a model fails with
`provider`, one with an API key from the environment too. Otherwise only a run whose provider has no
credentials does.

The container runtime's stop timeout must exceed `--grace-seconds`, with room for cancellation and
the history flush. Docker's default of 10 seconds is below the default grace of 25 seconds, so set
`--stop-timeout 35` with `docker run`, `stop_grace_period: 35s` in Compose or
`terminationGracePeriodSeconds: 35` in Kubernetes, and 90 in each of them for saved tasks.

Port 8080 is the [health check](#health-check) and [metrics](#metrics). It listens on all
interfaces of the container, and once start-up has completed it serves the constant `ok` and the
metrics. The image's `HEALTHCHECK` asks it
every second during the first 30 seconds until the container first reports healthy, then every 30
seconds, so the container reports healthy only once start-up has completed. A command that drops
`--health-port 8080` also needs `--no-healthcheck`.
Publish the port only where a probe or a scraper from outside needs it, because whoever reaches it
can read the task names and workflow IDs in the metrics.

`build/container-smoke.sh <image>` checks an image with Docker, `curl` and `jq` and no model
provider. It starts the server with `--memory` and with no storage option, then on a Postgres
container on a network it creates: it runs a polled TypeScript workflow, reads the run through the
API inside the container, checks that a second server on the same database is refused, and lists
the run from a new server with `--read-only` for the root filesystem, the workspace mounted
read-only and no writable mount but `/credentials`, so any other write would fail the run. That
check makes no model request, so it does not show that one writes no temporary file: keep the
tmpfs at `/tmp` shown above. Last, a server with `--ref` and `--publish`, a read-only root, that
tmpfs and a repository volume it owns, publishes a draft with the image's own `git`, and the script
checks that `GET /commit`, a run started afterwards and the branch name the new commit, with the
publisher of the settings as its author.

### Run a commit from a sidecar

To run committed tasks in a container, keep a full clone beside the server, for example with a
[git-sync](https://github.com/kubernetes/git-sync) sidecar on a shared volume, and serve it with
`--ref`. The server never fetches, so the sidecar is what brings new commits, and the server runs one
only once it is [deployed](#deploying). This recipe mounts the repository read-only and lets the
sidecar move `HEAD`, so the server cannot [publish](#publish-a-draft) in it: a server that publishes
owns its repository.

```sh
docker volume create quasit-repository
docker run --rm --user 0 --volume quasit-repository:/repository --entrypoint chown \
  example/quasit-server 65533:65533 /repository
docker run --detach --name quasit-sync --volume quasit-repository:/repository \
  registry.k8s.io/git-sync/git-sync:v4.8.1 \
  --repo=https://git.example.com/workspace.git --ref=main --root=/repository --link=current \
  --depth=0 --submodules=recursive --git-gc=off --period=60s
docker run --detach --name quasit --restart unless-stopped --stop-timeout 35 --read-only \
  --tmpfs /tmp \
  --volume quasit-repository:/repository:ro \
  --volume quasit-credentials:/credentials \
  --env DATABASE_URL \
  example/quasit-server serve --workspace /repository --ref HEAD --health-port 8080 --api-port 8081
```

- The sidecar runs as uid 65533 and cannot write a new named volume, which belongs to root, so the
  `chown` hands the volume to it before it starts. The server's `node` user only reads the volume,
  so the files the sidecar writes must be readable by it.
- The recipe pins git-sync v4.8.1 and relies on that version's layout of its root directory: the
  root holds the `.git` store, and its `HEAD` is moved to each synced commit. git-sync does not
  promise that layout across versions, so check it before changing the tag.
- `--depth=0` is required. The sidecar's default depth of 1 makes a shallow clone, which the server
  [refuses](#run-a-commit).
- `--workspace` names the sidecar's root directory, the one that holds `.git`, not its `current`
  link, which points at a checked-out worktree.
- `--git-gc=off` is required. By default the sidecar collects every commit that its ref no longer
  reaches after each sync, so once the branch's history is rewritten the deployed commit is gone
  from the store. The [pull](#pull-a-newer-commit) is then refused as `rejected` and not as
  `not_fast_forward`, the next start fails because the deployed commit is not a commit in the
  repository, and the [source](#http-api) of the runs of those commits answers `404`. With `off`
  the sidecar runs no garbage collection and keeps every commit it has fetched, so its store only
  grows.
- A workspace that mounts a submodule needs `--submodules=recursive`, so that the submodule's
  store holds the commit the workspace records. The sidecar keeps that store in the git directory
  of the worktree of the commit synced last, under `.git/worktrees`, and removes it with the
  worktree, whatever `--git-gc` says. An older commit of the submodule stays readable only while a
  branch or tag of the submodule's repository reaches it. If the submodule's history is rewritten
  and nothing there still reaches the old commits, the mounted tasks of every earlier workspace
  commit are gone: the running server goes on with what it loaded, but on its deployed commit it
  starts again [with no tasks](#a-workspace-that-does-not-load) until a pull loads the commit synced
  last, and the source of earlier runs answers `500` when it is next loaded.
- `--ref HEAD` names the commit synced last when it is read. To pin one instead, give a full
  object name. A tag works only if the sidecar itself syncs that tag: its store holds no tags, only
  `refs/heads/git-sync`, so any other tag fails as `Not a commit`.
- Start-up fails until the sidecar has moved `HEAD` to its first commit, so start the server after that or give it a restart policy, as
  `--restart unless-stopped` does above. git-sync also moves `HEAD` before it has fetched a changed
  submodule and published the link, so a server started in that moment can find a mount whose
  submodule commit has not arrived yet and start with no tasks; a pull or a restart then loads it.

## Database

When the environment sets `DATABASE_URL` to a Postgres connection string, the server keeps run
history, workflow state, [leases](#leases), [key-value entries](#key-value-store) and, with a key,
[secrets](#secrets) in that database through [its store](#store), tested against
Postgres 19. The ready line
says `"history":"postgres"`, and workflow cursors, leases and key-value entries survive a restart.

The connection string is a secret, like the [secrets](#secrets) that the connections name. No log line,
start-up message or API response quotes it or anything the database or `pg` reports: a database
that cannot be reached or refuses the login fails start-up with `Could not open the database`, and
a failed query is answered or logged by its code only.

The database is opened before the engine, after the workspace files have been read, or with `--ref`
before them, because it holds the [deployed commit](#deploying). At start-up
the server applies the schema, eleven tables whose statements are idempotent, so an empty database
needs no preparation; the role needs the right to create tables in it. The database must use the
UTF8 encoding, or start-up fails with `The database encoding is not UTF8`. If a later start-up stage
fails, the database is closed with everything else, and the server exits with status 1.

Run one server per database. Start-up takes a session-level advisory lock on a dedicated
connection, and a second server on the same database fails start-up with
`Another server is using the database` and exits with status 1, without opening anything else or
disturbing the first. A server that dies without closing its connection keeps the lock until the
database notices: the lock session tells Postgres to drop a silent peer after about a minute, and
until then a replacement is refused in the same way, so let the supervisor retry. Connect to
Postgres directly or through a pooler in session mode: through a pooler in transaction mode, the
session-level lock does not work, and two servers can both obtain it.

If the lock connection is lost while the server runs, for example because the database restarted
or the session was terminated, another server may take the lock, so this one can no longer assume
it is the only writer. It logs `{"level":"error","msg":"database lost"}` once, stops at once as for
a second signal, cancelling what is running, prints `stopped` and exits with status 1, so that a
supervisor restarts it. A connection that ends cleanly is noticed at once. A silent network
partition is noticed after about 20 seconds of failed keep-alive probes. Until then the server
still writes through its other connections, so if the database released the lock sooner, as when
it ended the session during the partition, another server can be writing too for up to about
those 20 seconds.

Start-up marks unfinished runs as interrupted as its last step but one, on the lock connection;
the last stores the deployed commit when none is stored and its files load, and a start-up that fails there has marked
the runs and never reports them. If that
connection was lost earlier in start-up, for example while the inference driver was opening, the
marking fails and marks nothing, so a server that has taken the lock meanwhile keeps its runs.
Start-up then fails with `Lost the database lock`, or with `Database request failed` if the
connection went silent instead, and the server exits with status 1 without printing `ready`,
starting a workflow or answering an API request or a health probe with anything but `503`.

A database that fails while the lock connection survives is not fatal. Each statement is bounded
by a 5-second statement timeout, which the client backs with its own a second later, and a new
connection by a 5-second connection timeout. Parameters in `DATABASE_URL` take precedence, so
`statement_timeout` or `query_timeout` there changes these bounds or, with `0`, breaks them, as
the [store](#timeouts) describes. A write that fails with the
client's timeout may still be applied by the database later, since giving up does not cancel a
statement already sent: a run or event reported as failed may be in history, and an older workflow
cursor can be stored after a newer one, so a source must tolerate seeing items again. A run whose
history cannot be written fails or is refused as with any history store, `GET /runs` answers
`503` `unavailable`, and a workflow whose state cannot be read or written logs `poll failed` with
`internal` and ticks again at its next interval.

At shutdown the database closes last, after the engine has drained and the connections have
closed, so cancelled runs and notifications record their outcomes.

## Saved tasks and cases

`src/saved/save/` keeps tasks and their test cases in Postgres as versions that never change. Only a
[server of saved tasks](#serve-saved-tasks) uses it. A
text that an author writes is stored as the bytes that were sent. It need not be right: a version with a broken text
is saved, so that a later edit can repair it. The result names a field that is blank or has a fault in its JSON, but
never `source`. The preparation tells the rest, such as a `source` that does not compile, a schema whose type is not
`object` or a limit below 0.

| Field of a task                       | Left out at creation | Most bytes in UTF-8 |
| ------------------------------------- | -------------------- | ------------------- |
| `description`                         | Empty                | 64 KiB              |
| `inputSchemaText`, `outputSchemaText` | Empty                | 1 MiB each          |
| `limitsText`                          | `{}`                 | 64 KiB              |
| `options`                             | `{}`                 | 1 MiB               |
| `source`                              | Refused              | 1 MiB               |

- An empty description or schema is one that is still to be written. The task cannot be prepared without it, and
  nothing is put in its place.
- `limitsText` is an object with any of `timeoutMs`, `maxDepth`, `maxConcurrency`, `maxToolCalls`,
  `maxModelRequests`, `maxTokens` and `maxBytes`, each a whole number from 0. A limit that it leaves out is for
  the host that runs the task to set.

Tasks, sets, connections and built-in tools are referred to by their IDs alone. The name of a task and the set that it
is in are labels: no version, digest, check or review has them. `renameTask`, `moveTask`, `createSet`, `renameSet` and
`deleteSet` are edits of a save like any other, but hold at once for Draft and Live, and a save of these alone makes no
new draft. So a rename is neither reviewed nor published, and no rollback takes it back.

- A task and a [workflow](#changes-of-the-settings-of-saved-tasks) are in one set each, or in the default set without
  one. A set holds no other set, only puts them in order and can be empty. It is deleted only while no task of Draft or
  Live and no workflow is in it, and is else refused as `set_not_empty`. What names a set that is gone is in the
  default set.
- A name starts with a letter, a digit, `_` or `-` and goes on with these and `.`, and no set is called `default`.
  Any other is `malformed`. People are shown `<set>/<task>`, or `<task>` in the default set.
- A new task, a rename and a move are refused where another task of Draft or Live in the same set has the name, and a
  set where another one has it. Letter case does not count. Nothing else goes by that: after a rollback two tasks of
  one name can be live, and both run.
- Who creates a task or a set gives its ID, which none ever had here. So one request can create tasks that call each
  other.
- `quasit_label` has who gave which label and when. Rows are only added, and the newest of a thing counts. They are
  never deleted, so the tasks of old runs and versions still have names.

A case has `inputText`, `expectedOutputText` and up to 1,000 `fixtures`, whose texts come to at most 1 MiB together.
Without `expectedOutputText` the output is not compared, and an edit clears it with `null`. A fixture is the answer
of one tool or task: `recorded` for exactly the input that it has, or `mock` for every other call. It allows no
call to be made.

- `target` says by its ID what a fixture stands in for, as that of a tool says what the tool leads to. One that is not
  there is saved, and the check finds it.
- Two `recorded` fixtures for one input of one target may be there if their outputs are the same. If these differ,
  the case is saved with the diagnostic `contradictory_answer`, and its check does not pass. Here, as in a run, the
  order of the keys counts, and so does the sign of a zero.
- An edit replaces only the fields that it has. `fixtures` is the whole list.
- The result has at most 20 diagnostics of one task or case, and `omittedDiagnostics` counts the others. None of
  them quotes what was written.

### API of saved tasks and cases

`savedApi` in `src/api/saved/app.ts` answers these operations. Only a
[server of saved tasks](#serve-saved-tasks) has them. They are marked `x-internal` in the API document, so the
`GET /openapi.json` of a server with a workspace leaves them out.

| Operation                                      | Answers                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| `GET /v2/workspace`                            | The heads of Draft and Live, the sets, and whether the last check was of this draft     |
| `POST /v2/workspace/read`                      | The members of Draft, of Live or of one activation in pages, or named ones in full      |
| `GET /v2/activations`                          | What was live, the latest first, in pages                                               |
| `POST /v2/activations`                         | The activation that a reviewed publication or rollback made live                        |
| `GET /v2/tasks/{taskId}/history`               | The publications and rollbacks that changed one task, the latest first, in pages        |
| `POST /v2/draft/saves`                         | `200` with the result of the save, `202` while it is not known, `409` with what differs |
| `GET /v2/draft/check`                          | What the last check of the draft found, what it covered, and what waits to be checked   |
| `POST /v2/checks/draft`                        | `200` with the report on all of a snapshot, once its check has ended                    |
| `POST /v2/checks/test`                         | The same for one test, with what its start needs if nothing stands against it           |
| `POST /v2/reviews`                             | The review that was opened of the draft, or of an earlier activation to go back to      |
| `POST /v2/reviews/{reviewId}/examine`          | What the candidate would change, what stands against it and what has to be accepted     |
| `POST /v2/reviews/{reviewId}/acknowledgements` | All that was accepted for the review                                                    |
| `GET /v2/settings`                             | The live settings, the names of the secrets and the connections that could not be built |
| `POST /v2/settings/changes`                    | What a change of the settings made and left blocked, or all that stands against it      |
| `GET /v2/providers`                            | The providers that one can sign in to, and how each and its newest sign-in stands       |
| `POST /v2/providers/{providerId}/sign-in`      | The code to sign in with, the address to enter it at and until when it holds            |
| `POST /v2/providers/{providerId}/sign-in/stop` | How the provider stands once the sign-in that was under way has ended                   |
| `POST /v2/providers/{providerId}/sign-out`     | How the provider stands once its credential is removed                                  |
| `POST /v2/runs`                                | `200` with the ID of the run once it is queued, `422` with why it may not be started    |
| `GET /v2/runs`                                 | The runs, live and test, the latest first, in pages, with filters and finer statuses    |
| `GET /v2/runs/stats`                           | How many runs of a window there are by status and slice, and how many have not ended    |
| `GET /v2/runs/tokens`                          | The tokens that each task used in each hour of the last eight days, by its ID           |
| `GET /v2/runs/{runId}`                         | One run with its calls, its turns, its models' use and its saved versions               |
| `GET /v2/runs/{runId}/source/{taskId}`         | One task that the run reaches, as it was written when the run was admitted              |
| `GET /v2/runs/{runId}/test-result`             | The verdict on a test of a saved case, and what answered each of its calls              |
| `POST /v2/runs/{runId}/cancel`                 | When the run was first asked to stop and what came of it, or that it had ended before   |
| `GET /v2/notices`                              | Failures that nobody was told of yet, the oldest first, in pages, and what blocks each  |
| `POST /v2/notices/dismiss`                     | What is decided of the failure: that nobody is told, or what was decided before         |
| `POST /v2/workflows/{workflowId}/poll`         | `202` with how the poll stands that the request began, `409` with what keeps it from it |
| `GET /v2/polls/{decisionId}`                   | What became of one poll of a workflow, with the ID of the run that it started           |
| `POST /v2/polls/{decisionId}/stop`             | How the poll stands that is to stop now, or that had ended before                       |
| `GET /v2/workflows/state`                      | Whether each live workflow can run, what occupies it, its last time and its next ones   |
| `POST /v2/workflows/{workflowId}/cursor`       | What the cursor of a changed source belonged to before the choice and does after it     |
| `GET /v2/tools`                                | The tools that a task can be granted, what they take and give and which only read       |
| `POST /v2/receipts/lookup`                     | `200` with the answer of the command or `unseen`, `202` while it is not known           |

- Who asks is given to `savedApi` with each request, and what they may do with its services. Without the right the
  answer is `403` before the body is read. The right is looked at again before the answer, so a `403` to a save does not
  say that nothing was saved.
- A save, a start, a poll, the opening of a review, a publication, a change of the settings, the choice of a cursor
  and the dismissal of a failure are commands, each bound to the bytes of its body. The same bytes with the same `requestId` get the first
  result again, or how the poll stands by then, and other bytes get `409` with `reused`, also where only white space
  differs. Once its [receipt is deleted](#what-is-deleted-again), either gets `410` with `expired`, unless the workspace
  was restored since.
- The lookup of a command carries out nothing. It tells a recorded command as the command itself is answered when it is
  sent again, and also asks for the right to the operation that its receipt names.
- A refusal has a `code` and, where one place is at fault, a `reason` and a `pointer` into the body. It tells
  IDs and names as they were sent, also where something else was pasted in their place, and no other text of the body.
  A fault of the server is `internal` without its message. It and each `unavailable` have a line in the log, with the
  method, the pattern of the path and the code. What is asked before the server is ready has none.
- A review is its opener's alone. Another one's, and one that is over, is `404`. Once something that it rests on has
  changed, the next examination and the publication answer `409`, and the `reason` says what. To accept an item does
  not look at that and can still answer `200`. To examine a review can take as long as a check of all tasks, and goes on
  when the caller leaves. It executes nothing.
- The `names` of a review's changes tell what each changed task, and each task that one of these calls, is called now.
  Nobody is asked about a rename, so `earlierName` tells what it was called when the live code became live, where that
  is another name or set.
- A publication goes by one finished review, in which all that is required was accepted, and opens none by itself.
- The `labelSeq` of the heads goes up with each change of a label, and so does `visibleSeq`. The lists of members have
  the names and sets of now, also those of an earlier activation.
- What changed a task is told by its ID from what was live before each publication and rollback. A rename is no change,
  a removal is told without a version, and a task that was never live has no history.
- The settings are for whoever may change them. A secret is told by its name, and its value is in no answer, no
  refusal and no log. One with another value is another request, so to learn what came of a change, send the very same
  bytes again or look the command up.
- To see the providers, to sign in and to sign out takes the right to change the settings. These are no commands, have
  no `requestId` and store nothing in the database. Only the answer to the beginning of a sign-in has its code. Another
  window is told that one is under way and until when. It cannot show the code, but it can begin anew, which ends the
  first one, and the first window is told so. Each is right to repeat: a sign-in that begins again has another code.
  None can be begun where there is no file for credentials, which is `404` as an unknown provider is.
- A page of runs can be short of its limit, or empty, and still have a `next`, since one request reads a bounded
  number of them. Figures of more runs than that are `422` with `too_many_runs`. Once the caller has left or
  30 seconds are over, which is `504`, either reads to the end of the page that is under way. Both tell of every run to
  whoever has the right to read at all.
- One run is told to whoever may see that very run, which is asked before anything of it is read and again before the
  answer. To others it is `404`, as one that never was. Its conversation is told only as
  [its tree](#the-tree-of-one-run) allows. A run of which a saved step does not open is `500` with `damaged_run`. Two
  runs are read at once, and another is `503` with `busy`. Once the caller has left or 30 seconds are over, a read ends
  with the step that is under way.
- The saved versions that a run was admitted with are its `selection`, which is read once the calls are. If they
  [cannot be proven](#order-of-a-read), it has the reason in their place, and the rest of the run is told all the same.
  A read of them that has begun goes on to its end and holds its place also after the caller has left, as that of a
  source does.
- A source is told of the tasks that the run reaches alone, and without the case that the run is a test of. Any other
  task is `404`, as is every task of a run that the caller may not see or that is deleted meanwhile.
- [What a test shows](#what-a-test-of-a-saved-case-shows) is told to whoever may see the run, which is asked as often.
  It has no input, output or text. A test that was given its input is `exploratory`, also while it goes on. A run that
  is no test, and one that is to be deleted, is `404` too.
- To stop a run is a right of its own beside that to read, and who may not see the run gets `404` and stores nothing.
  The answer does not wait for the run, which [stops soon after](#requests-to-cancel) unless it ends before. It tells of
  the first request, whoever asks again and however often, and never who made it. A caller who leaves does not take it
  back. A `503` or a `504` does not say whether the request was stored.
- The list of failures tells of every run, as the list of runs does. What blocks a failure is what `blockers` of
  [the notices](#notices-of-failures) knows at that moment.
- To dismiss a failure takes the right to read and the right to change the settings, and so does the lookup of it. One
  of a run that the caller may not see is `404`, as one that never was. An answer never says who dismissed the failure
  or why, and neither does the receipt.
- Whoever may start a workflow may have it polled, also while it is switched off. The answer comes once the poll is
  reserved, and does not wait for its source. The same request tells how that poll stands by then, and begins none.
- One poll is told with the ID of its run to whoever has the right to read at all, and to whoever asked for it. Nothing
  tells of the cursor, of what the source returned or of the text of an error.
- To stop a poll takes the right to stop runs beside that to read. The answer does not wait for the source, so a poll
  that is to stop can still be `running`. One that was decided before stays as it is, and so does the run that it started.
- The state of the workflows is read in one view of the database, by `readView` of `openSealedReads`, so that all of it
  is of one moment and of the one activation that it names. Only what is being installed is looked at after that. What
  keeps a workflow from being started is told by IDs, the first 20 of it, and is found as
  [a start](#starts-of-runs-of-saved-tasks) finds it, its input included. Of a poll, what its source will return is not
  known. It makes about 20 queries for 200 workflows together. Its runs are named to whoever may read, as the list of
  runs names them. The last poll that it tells is one that the timer asked for and that was not cancelled.
- What a cursor holds is in no answer. Where [a changed source](#progress-of-polls) waits for a choice, any reader
  learns which parts changed, and only whoever may change the settings what they were, since that names accounts and
  addresses. The choice and the lookup of it take the right to read and the right to change the settings. A choice goes by
  what the state told, which the sender gives back as it was. What is live is read before the decision, which then looks
  up the receipt first. So a retry gets its answer also once the workflow is gone or if that read fails, but it waits for
  the read, each query of which has a time limit. If the read fails, a new choice fails too. Who chose is stored nowhere
  and logged nowhere.
- Each connection is asked for its tools at every look, once for all who look at the same time. A look waits 5 seconds
  for that. The asking goes on with the time of a check, whoever leaves, and the next look has what it came to. The tools
  are those of the connection that the settings had as the request came: what another one answers that is installed
  meanwhile is not told. One that is not installed yet, as right after a change, is `seen` or `unknown`.
- A zero keeps its sign in both directions. Read and write these bodies with the functions of
  `@quasit/api/internal`, since `JSON.stringify` alone drops it.

## Preparation of saved tasks

`src/saved/prepare/` turns a version of a task that is stored in Postgres into what a run executes, and
keeps it. Only a [server of saved tasks](#serve-saved-tasks) uses it.

`PreparationCoordinator` is given `decide` of the stores, reads of the same database and `prepare` of a
`TaskPreparer`, which compiles in a process of its own. `prepare` takes the ID of a snapshot and the IDs of
tasks in it, or `all`, and answers for each what its version came to. It goes by that snapshot, whatever the
draft is by then, and says nothing of whether the snapshot passed a check. IDs that the snapshot does not
have are listed as `missing`, and a snapshot that is gone is `stale`.

| Answer        | Meaning                                                                       | Stored                                 |
| ------------- | ----------------------------------------------------------------------------- | -------------------------------------- |
| `prepared`    | `readProduct` reads the product, and checks it.                               | The product, with its digest.          |
| `refused`     | The author has to correct the field that is named.                            | The diagnostic.                        |
| `busy`        | Another attempt has the version, or the process has another one.              | Nothing.                               |
| `unavailable` | It is not known what the version comes to.                                    | The failure, if trying again can help. |
| `damaged`     | What is stored cannot be read, or is not what the snapshot says.              | Nothing.                               |
| `stale`       | The snapshot does not have the version any more, or the attempt was too late. | Nothing.                               |

- A product has the artifact and what the task says of itself: its description, both schemas parsed, the limits
  that it sets and its options. It has nothing of the tasks that it calls. A schema is an object schema that core
  compiles, of at most 32 KiB. A task whose model is of Amazon Bedrock is refused (`model_unsupported`), as
  [no run could ask it](#admission).
- An outcome is stored once for each version and ABI, in `quasit_task_outcome`, and never changed. A
  version is prepared anew only for another ABI. A second result that differs rejects, and so
  does a stored diagnostic that cannot be read.
- An attempt claims its version in `quasit_task_attempt` before it reads it. The claim holds
  for 60 seconds by the database's clock. While it does, the attempt can retire it and insert the outcome in
  the same transaction, which holds the lock of the workspace, so nothing takes the version over in between.
  The commit itself can come after the 60 seconds. An attempt that is later than that changes nothing,
  whatever it has to report. It is told `stale`, or, if an outcome is stored by then, that outcome where
  its own is the same, and it rejects where its own differs. No transaction is open while a version is prepared.
- After a failure the version is tried again only when someone asks: a second later at the earliest, then five, and
  a minute after the third failure in a row and every later one, whichever servers saw them. `retryAt` says from
  when on, in the database's epoch milliseconds. No version is given up. An attempt that never said how it ended
  counts as `abandoned` once its claim has run out. The first decision on the version after that writes it down, so
  it stays so if the database's clock goes back.
- A version over the limit of 32 MiB, or an ABI that the process does not know, is `unavailable` without
  either. It is not counted, so whoever asks after the limit or the ABI has changed gets an attempt.
- Both tables go with the version. They are created by `applyProductsSchema`.

## Checks of saved selections

A product says that one task compiles by itself. A check tells whether the tasks of one saved snapshot fit together,
and its cases to them. `src/saved/check/` makes checks, decides who may have one made and stores what may be stored
of it. It runs no task or case and calls no tool. Only the [opening of a server of saved
tasks](#opening-of-a-server-of-saved-tasks) opens it.

`openSavedChecks` in `open.ts` is given the stores, the server's one `TaskPreparer`, a `ContractSource` and the
`CheckRules`, which say who may ask and what a check is made in now, such as the settings and the generations of
the connections. It gives two ways to a check, which share one queue:

- `draft.wake()` has the draft checked that waits for it. Pass `onSaved: () => void checks.draft.wake()` and
  `contextOf: saveContextOf(rules)` to `saveDraft`. Opening wakes it once, for what an earlier server left. A save
  needs no other permission for its check, and is saved whatever becomes of it. Its row in `quasit_draft_check`
  stays until a check of that very draft, in the present context and of no fewer tasks, has finished. After a
  failure the feed tries again by itself, a second later at the earliest, then after 5 and 30 seconds and then
  every 5 minutes, for as long as the draft waits. A version that could not be prepared meanwhile is then tried
  again too, unless it still has to wait after its last failure. If the context changed since the save, the check is
  of every task.
- `selections.check` answers a test or a review of one exact snapshot, whatever the draft is by then. Equal
  requests share one check. A caller that goes away leaves its pin until the check has ended. A test is asked for
  by its `root`, what it `may` really do and what it is `given`, as for [its start](#starts-of-runs-of-saved-tasks).

`close()` ends both. A server that stops calls it first, which starts no other check, then closes its `TaskPreparer`,
which ends the check that runs, then waits for what `close()` gave, and closes its stores last. No claim of a check
is left then, unless the database fails as it is given up, and the next server can go on at once. What waited its
turn is `busy`, and a save stays pending.

The scope says what is looked at:

| Scope    | Tasks                                                        | Cases           |
| -------- | ------------------------------------------------------------ | --------------- |
| `save`   | Those that changed, their callers, and all that these reach. | None            |
| `test`   | The root and all that it reaches.                            | The one, if any |
| `review` | All, used or not.                                            | All             |

### Order of a check

1. `CheckRules.mayCheck` is asked about whoever wants a test or a review. Nothing of a version or a product is
   read for one who may not. The snapshot is then pinned for that one request.
2. When its turn comes, the check goes on only if the draft or someone who may still have it made waits for it. The
   same decision makes a `CheckGrant`, without which no version is read.
3. The members are counted, and what each task of the snapshot calls is read under that grant. Every task in scope
   is then prepared that has no stored outcome yet.
4. The check claims its request in `quasit_check_attempt`. That asks again what step 2 asked, and makes the grant to
   check.
5. `SavedChecker` reads the selection under the grant of the claim, asks the `ContractSource` for the tools that are
   called and for no other, and compiles in the process of the `TaskPreparer`. Each task is compiled against the
   types of what it calls now, whatever its product was made with.
6. The answer is held to every task and case that the scope reaches by what the server itself read.
7. One transaction, under the lock of the workspace, looks whether the claim still holds, someone still waits and
   the members, their products and the context are what they were. Only then is anything stored.
8. Each caller is looked at again before it gets the result: its pin has to hold, it has to be allowed still and
   the context has to be the same.

No transaction is open during steps 3, 5 and 6.

### Answers

| Answer        | Meaning                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------- |
| `checked`     | The report. With nothing wrong it has a `validation`, whose `outstanding` is yet to accept. |
| `refused`     | The actor may not ask, or there can be no such test: see below.                             |
| `stale`       | The snapshot is gone, or something that the check was made from has changed.                |
| `expired`     | The pin of the request ran out.                                                             |
| `busy`        | Too many wait, the checks are closed, or an attempt at the same that nobody ended holds.    |
| `unavailable` | The host failed or a limit was reached, with a `reason` if it is known.                     |

A test is `refused` as an `unknown member` where the snapshot does not have the task, or the task not the case, and as
`malformed` where no request to start it could say the same.

`unavailable` says nothing of the content and is never stored as a verdict. A process that died, a timeout, a full
heap, a preparation that failed and an answer that does not cover the scope all come to it. Tasks and cases in a
report are sorted by ID. Each task has one of these verdicts:

| Verdict      | Meaning                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------- |
| `valid`      | All of it was checked, and nothing stands against it.                                             |
| `invalid`    | The author has to correct what the findings name.                                                 |
| `blocked`    | Nothing is wrong with it, but a task that it reaches cannot be used.                              |
| `incomplete` | Not all could be checked: a part of it was not prepared, or the interface of a tool is not known. |

A tool whose server cannot be asked is checked against the interface that the binding expects, or that was seen at
the same destination. The report then lists the binding as `unresolved`, with the digest of that interface. In a
test, a mock of the case for that tool settles such a binding. Without either interface the task is `incomplete`,
whatever is mocked.

Where nothing was seen of a tool, all checked bindings that expect an interface of it have to expect the same one. If
they do not, each of them has the finding `incompatible`, whatever is mocked, and no answer of a case for the tool is
compared with an interface.

With `// @ts-nocheck` a source turns off the check of its own code, its calls of tools included, as `as any` does for
one expression. Only its default export is then still held to its contract. `POST /check` of the
[HTTP API](#http-api) does the same.

### Limits

A selection over a limit is not checked in part.

| Limit                                                     | Value                  | Beyond it             |
| --------------------------------------------------------- | ---------------------- | --------------------- |
| Open requests for a test or a review                      | 64                     | `busy`                |
| Different tests and reviews that wait for their turn      | 8                      | `busy`                |
| Tasks and cases in the snapshot                           | 10,000                 | `selection_too_large` |
| Versions, products and diagnostics, by length before read | 64 MiB                 | `selection_too_large` |
| Interfaces of outside tools                               | 8 MiB                  | `selection_too_large` |
| Time to ask for them                                      | 10 seconds             | See below             |
| Time in the process                                       | 30 seconds             | `timeout`             |
| Time from the claim to the answer                         | 100 seconds            | `timeout`             |
| Claim of an attempt                                       | 2 minutes              | `stale`               |
| Heap of the process, and again of its compiler            | 256 MiB                | `out_of_memory`       |
| Findings of one task or case                              | 20, others are counted |                       |
| Report                                                    | 8 MiB                  | `report_too_large`    |
| Evidence                                                  | 16 MiB                 | `unavailable`         |

After the 10 seconds a connection counts as one that cannot be asked, while built-in tools end the check as `failed`.

Step 3 reads the versions of all tasks in the snapshot, whatever the scope. If the members are more than 10,000 or
those versions come to more than the 64 MiB, the check ends there as `selection_too_large`, before anything is
prepared or claimed. A version over 32 MiB cannot be prepared, and is neither read nor counted there. All cases are
read too, for their names, and no limit holds for the bytes of those. One that cannot be read ends the check as
`damaged_record`. A save whose check ends so stays pending, and is tried again like after any other failure.

200 tasks of which each calls four took 10 seconds from the end of the save to the stored feedback, most of it to
prepare them one after the other, and 5 seconds to review once they were prepared. An edit that concerned 7 of them
took less than 1. None held up the server's thread for more than 40 ms, on a machine with 64 cores. A single version
of 31 MB does so for a quarter of a second, since its links are read there.

### What is stored

`applySavedTables` creates all tables of saved versions, also those of other sections that refer to them. Only the
[opening of a server of saved tasks](#opening-of-a-server-of-saved-tasks) calls it. All times are by the database's
clock.

| Table                   | What it holds                                        | For how long                                            |
| ----------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| `quasit_draft_check`    | The check that the draft waits for.                  | Until it has finished.                                  |
| `quasit_draft_feedback` | The report on the newest save that was checked.      | Until the next one replaces it.                         |
| `quasit_selection_pin`  | One request for one exact test or a review.          | Until it is answered, or an hour.                       |
| `quasit_check_attempt`  | The claim of a check.                                | Until it ends, or two minutes.                          |
| `quasit_validation`     | The evidence of a test or review with nothing wrong. | For a day after it expires, and while any row names it. |
| `quasit_abi_recheck`    | Which check was accepted for code that is live.      | For good, and the evidence of that check with it.       |

- What a finished check stores is one transaction. If the connection is lost before Postgres answers its `COMMIT`,
  nobody is told a result, and either all of it is stored or nothing.
- A checker that fails gives its claim up at once, as does a check that `close()` waited for. The claim of a server
  that went away runs out.
- Feedback is JSON with `form` 1 and the report. Feedback in another form is taken for none, until the next check of
  a draft replaces it.
- Evidence is JSON with `form` 1, which `stored-evidence.ts` describes. It has the subject with every task, version,
  product and call, the context, the version of the checkers, the unresolved bindings and both times.
  `evidenceCodec` refuses any other form or field. Keep it reading every form that was ever stored.
- `readEvidence` rejects evidence whose digest or checksum is wrong, or that does not fit its row or the snapshot
  and scope that it is asked for. The checksum detects accidental change. It authenticates nothing.
- Expired evidence, and what earlier checkers found, stays readable. Whoever decides by evidence asks `stillHolds`
  under the lock. It compares the time, the context, which names the version of the checkers, and the ABI that each
  task of the snapshot was prepared for with that of this server.
- Pins, attempts, the feedback and evidence keep their snapshot from being deleted.

### What is deleted again

`keepCollecting` in `src/saved/collection/keep.ts` deletes what nothing needs any more, when it is opened and then
every hour:

1. Evidence of checks that expired more than a day ago and that no row names, after the reviews that have expired. It
   stays for that day so that whoever read its review or named its ID while it was good does not find it missing a
   moment later. A start of a test that names it is refused with `outdated_check` until it goes, and then with
   `unknown_check`.
2. Snapshots that no row names, whatever their age, after the pins and the attempts that have expired. Their members go
   with them, and the versions that no other snapshot has.
3. Receipts of finished commands whose window closed more than a day ago, the oldest first. Such a command is refused
   with `expired` from then on, also if the clock is put back. No window after the last of theirs is closed by that.
   All receipts of an earlier restore epoch go too, since commands are looked up only in that of the workspace.
4. Failures of a source, a target, a connection or a workflow whose [notice](#notices-of-failures) was decided more than
   30 days ago, with the decision. One that is pending stays, and so does the count of the failures of each subject. The
   failure of a run is not among them.
5. [Polls](#progress-of-polls) that were decided more than 30 days ago, with what they occupied of their workflow. One
   whose source still goes on stays, and so does one that let go of its workflow since then: a slot of a schedule that
   is decided late asks whether the workflow was occupied at its time. One whose command has a receipt stays too. No
   interval is as long as 30 days, so a timer whose last poll went is due at once, as it would be with it.

What names evidence or a snapshot is read from the foreign keys of the database, so a new table keeps what it
references. Each transaction deletes a few rows, and those of the first three kinds lock the workspace, so a save, a
publication or a start can come before the next one. Failures and polls go without that lock, since nothing changes them
any more. After a failure it begins again a minute later. The log is told of the first failure in a row, without its
text, and how many of each kind were deleted. `close` leaves the rest. It waits for the transaction under way, for 30
seconds at most, and then up to a second for the answer to a commit that was sent.

Give it sessions with a limit for a statement, and a database that has `occupancySchema` too. The 30 seconds end only
the wait in this process: a statement that waits for a lock of somebody else goes on in the database, with the workspace
locked.

## Opening of a server of saved tasks

`openSavedServer` in `src/server/saved/open.ts` opens all that the sections from [Saved tasks and
cases](#saved-tasks-and-cases) to [Notices of failures](#notices-of-failures) describe, with what reads and
deletes the runs, and answers `api`, `runs`, `lost` and `close`. [`quasit serve` without a
workspace](#serve-saved-tasks) calls it. A server with a workspace opens none of it.

It is given the URL of the database, the key of the receipts, that of the secrets and those of the sealed records, the
log, the grace of a shutdown, whether to hold the runs, and what opens the one inference driver. Since an opening can
wait for a database without end, `onLost` and `onFailure` tell of a lost lock and of a failed opening while it goes on,
the latter before anything is closed. It serves nothing by
itself. Whoever calls it serves `api`, and stops to do so before `close`.

### Order of the opening

1. The keys, the log and the grace are looked at before anything is opened.
2. The stores take the [lock](#one-server-per-database). From then on all that is decided goes through the session that
   holds it. Reads have 10 sessions of their own, and the local writes of runs, requests to cancel one and what deletes
   old records and runs have 10 others, where a statement may take 5 seconds and a transaction 10. What opens sealed
   records has as many as its readers have places, and one for the state of the workflows. The lists and figures of runs
   use the library's client.
3. The tables that are missing are created. An installation is made only in an empty database: records without a head
   fail the opening. `owner_generation` is raised, which tells what an earlier server left from what this one does.
4. What is live is read, and the connections are opened, and the inference driver with the saved limit of its sessions.
5. The one checker, and the checks of drafts and of selections. Who needs the checker waits for the one before.
6. The [runs](#how-a-run-of-saved-tasks-is-carried-out), since a run that is taken up needs all of the above. None
   begins before the opening has succeeded.
7. What the server does by itself: the follow-up of what is live, the
   [collection of old records](#what-is-deleted-again), the [notices of failures](#notices-of-failures) and the
   [deletion of old runs](#deletion).
8. The [schedules](#schedules-of-saved-workflows), once a check of the live code has come to an answer or has failed
   four times, which takes half a minute, or longer if a tool server does not answer. What a schedule starts before would
   be refused for good. The opening does not wait for this.
9. The [polls](#when-a-workflow-is-polled), after the schedules, once those of an earlier server were let go. That is
   tried again after 1, 5 and 30 seconds and then every minute, and nothing else waits for it. Until then a request for
   a poll is refused with `503` and `unavailable`. The sources have sandboxes and connections to models of their own.

Only the configuration, the database, its lock and the inference driver fail the opening, which then closes what it had
opened in the reverse order and rejects with the first failure. What is stored does not, and the log and the API tell
of it. The one exception is the version of the settings that is live: if it is damaged, nothing can be opened by it.

At the start, and after each publication and each change of the settings, a connection that could not be built is tried
again, the limit of the inference sessions is set, each connection is asked for its tools, and then the live code is
[checked again](#checks-of-live-code-after-a-release) if it has to be. All of this is one look, and another change waits
for its end. There is another look after 1, 5 and 30 seconds and then every minute, for as long as the check fails for
a reason that can pass or a connection did not tell its tools the last time that it was asked, be it by that check.
Once it has told them, the live code is checked again. So neither a tool server that starts late or fails for a while
nor the claims of a server that died keep anything refused. A check with any other answer is not made again before the
next change, and a connection that could not be built or whose secret has no value is not asked.

Whoever is let in may see each run that was admitted and that is not about to be deleted. An ID without a run is
answered as such a one is. A conversation is told if the run was admitted with it and the live settings still allow it.

Besides the lines that the sections of its parts name, the log has these:

| Line in the log            | When                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `connection not built`     | The connection named by `connectionId` cannot be used. Its `code` is that of the settings API. |
| `tools not listed`         | That connection did not tell its tools. It is told once, until it has answered again.          |
| `live task refused`        | The live code was checked again and may not run. `taskId` names the task if one is at fault.   |
| `live tasks not checked`   | What is live could not be read or checked, four times in a row.                                |
| `live tasks checked again` | That check was accepted, now or at an earlier start of the release. It is no error.            |
| `polls not opened`         | The polls of an earlier server could not be let go, four times in a row. Nothing is polled.    |
| `saved tasks not checked`  | The check of a draft or of a selection failed, and not because the server closes.              |
| `runs held`                | The server executes no run, for `reason`.                                                      |
| `signed in`                | The credential of the `provider` was stored.                                                   |
| `signed out`               | The credential of the `provider` was removed, or there was none. Nobody is named.              |
| `sign-in ended`            | A sign-in to the `provider` came to nothing, for one of its fixed words as the `reason`.       |
| `database lost`            | The lock is gone.                                                                              |

The tools that a connection last told are kept in memory. While its server cannot be asked, a check goes by them, and
without them it finds the tools `unknown`.

### While the runs are held

`runs` is then `held` with the reason of [held runs](#held-runs). The server answers all reads, saves, checks, reviews,
publications, changes of the settings and lookups, so that what is wrong can be repaired. A start is refused with `503`
and `unavailable`, and no run is executed. A request to cancel a run is stored, and decided only once the runs are
carried out again. No schedule starts anything, nothing is polled, no failure is looked for or told, and no old run is
deleted. A request for a poll is refused as a start is. How a poll stands is told, and that it is to stop is stored. Only
old records are collected. The next opening decides anew whether to hold the runs, and tells what was not told.

### Order of the close

`close` refuses each new command and read with `503` at once, and ends whatever a tool server is asked for a check. In
the same moment it has no other run begin, and stops the checks with the checker and all that the server does by itself.
The sources of polls are ended then too, and each poll is stored as `cancelled`, which is waited for 10 seconds at most.
What waits for its turn to be decided after that is given up, and a source that still goes on has not stopped. What a
source had returned or would have comes again, since its cursor did not move. The runs that go on have until the end of
the grace that was given. What else is under way is waited for about 10 seconds at most on the database, and half a
minute for a deletion by the library. After all of that it closes, one after the other, the inference driver, the
connections, the reads of sealed records, the sessions and, if all of that, the polls and the runs have stopped, the
stores with the lock. Otherwise the lock is kept until the process ends, so that no other server has the database while
something of this one goes on. A run that ends in the grace is looked at for its failure by the next server, since the
database has all that this needs. It goes on past what fails, and rejects with the first failure. The runs close what
they send requests with. A second call ends the grace, and both answer the same. `abandoned` says that a run did not
stop, for which the process has to end. Nothing bounds the close while another session locks the rows of a run that the
library deletes, since its shutdown waits for that, so whoever runs the process ends it by force after a time of its
own.

If the lock is lost, nothing can be started or stored any more. The server then closes without a grace, and `lost`
resolves. A poll that goes on is ended and stays undecided, which the next opening lets go. Runs that were cut off are
[taken up or marked](#evaluated-runs) by the next opening.

## What a run of saved versions was made from

A durable run has one argument, which is sealed. `src/saved/read/` proves that the argument and the saved versions
of a run are those that it was admitted with, before a source is shown or a task of the run begins. Only a
[server of saved tasks](#serve-saved-tasks) opens it.

`RunSelectors` in `src/durable/admission/selectors.ts` says what an admission selected: the epoch and the origin, the
activation or the rules and the case of a test, the settings, the snapshot with the digest of its members, the
evidence of the check, and every task that the root reaches, with its version, digests, ABI and bindings. They are
sealed in the argument and kept beside the run in the clear, with the SHA-256 of the sealed argument, in
`quasit_run_admission`. `form` is the number of their form. Another set of members is another form.

### Order of a read

`SavedRunReader.source` answers the source of one task of a run:

1. The caller's `mayRead` is asked about the ID of the run, also for one that is not there. Who may not see the run is
   `refused`, and nothing of it is read, so that neither a fault nor a wait tells them which runs exist. Then the
   admission is read, which holds no payload. A run without one is `refused`, and one that is to go is `deleted`, whatever
   the task. Of a task that the run does not reach nothing more is proven: after the fifth step it is `refused`.
2. The argument is read by the run's ID and the epoch that it was admitted in, without its result. The run that the
   library answers has to have that ID, epoch, workflow and application, whatever its filter let pass.
3. It has to be one string with the admitted digest. Only then is it opened, for that run alone, and its selectors
   compared with those in the clear.
4. The selectors are compared with what is stored: the settings, the activation, the evidence by its checksum, and
   the members of the snapshot. The bytes of the settings have to have the selected digest. A live run has those of its
   activation, as they can be changed after the publication that its evidence is of, and a test those of its
   evidence. The evidence of a live run has to be that of the last publication or rollback of its snapshot up to its
   activation, or one that was accepted for it since. What became live later is not looked at, and neither is the ABI
   that this server prepares tasks for. The version and the product of each task that the run reaches,
   and its case, are read and have to have their digests. No other version is read. The tasks that are reached and
   their bindings are made again from those versions. A test has to call the built-in tools by the names in its
   evidence. What else the run calls is compared by its ID, and its name is taken as admitted.
5. The admission is read again, whatever was found. A run that is gone by then, or is to go, is `deleted`. Of any other
   `mayRead` is asked again, and one that the caller may no longer see is `refused`.

`SavedRunReader.selection` answers the selectors by the same steps without the fourth. So it tells by what was sealed
which versions a run was admitted with, in one read for all its tasks, and not whether they are still as they were.

The names and the draft of today are never asked. That evidence has expired says nothing against a run that it
admitted. Nothing is compiled, and a product is not decoded.

A read keeps its place also when its caller has given up, and there are only as many as `limits` says. The place
is free once the read has ended, its last look at the admission and the permission included. The reader of the
sealed argument has places and a limit of its own. If that limit ends the wait, the place here can be free
before the library's query has ended, which then keeps its place there. Give that reader the client of
`openSealedReads`, which ends each read itself and repeats none.

### Answers of a read

| Answer        | Meaning                                                                                |
| ------------- | -------------------------------------------------------------------------------------- |
| `proven`      | The task as its author wrote it, with what was selected, and the case of a test.       |
| `refused`     | There is no such run, the caller may not see it, or it does not reach the task.        |
| `deleted`     | It was decided that the run goes, maybe while it was read.                             |
| `unavailable` | Too much is read at once, or a read failed or was late. It says nothing of the run.    |
| `damaged`     | The run is not what was admitted. Its `damage` says how. Other runs are not concerned. |

| Damage               | What was found                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `missing_status`     | The library has no such run in that epoch.                                                  |
| `wrong_scope`        | It answered another run, or one that names no application.                                  |
| `missing_input`      | The run has no argument.                                                                    |
| `invalid_shape`      | It is not one string, or the library cannot decode it.                                      |
| `digest_mismatch`    | It is another string than the admitted one, such as one that an earlier run of the ID left. |
| `key_missing`        | The server does not have the key that the argument names.                                   |
| `unreadable`         | It does not open as the argument of this run.                                               |
| `selector_mismatch`  | The sealed selectors are not those in the clear. `selector` names the first that differs.   |
| `selection_mismatch` | What is stored is not what was selected. `selector` names the first that differs.           |
| `damaged_record`     | A version, a product or the evidence is gone, was changed or cannot be read.                |

No answer and no error quotes what is stored.

### In the body of a run

The body of a run is given its argument, and must not ask the library for it, which would record a step. It opens the
argument, which reads nothing, and calls `requireAdmitted` once the admission is read. A run that the library calls
with anything but one string has no body: it ends as `record_invalid`, without a step.

`src/saved/load/` then makes what the run is carried out with, from the argument and the versions and settings that it
names. [The host of these runs](#how-a-run-of-saved-tasks-is-carried-out) calls it. The first two look up no name,
setting or grant of today, and nothing is compiled. An error that is not a `RunRefusal` says nothing of the run.

1. `readCase` reads the saved case that the run is a test of, and nothing else. With it `savedEnvelope` gives the task,
   the input, the limits and the rules of a test as an envelope has them, also of a run whose tasks cannot be read.
2. `loadRun` proves the saved versions as the reader does and opens their products. It gives the tasks, each with its
   version as the revision, the terms, and the policy that decides on each call. It also refuses a run that reaches a
   task of a driver (`unknown_driver`) or an ABI (`unknown_abi`) that this server does not have, or that may call a tool
   of the server's own which it does not have as it was (`other_tool`). The terms of a test grant every binding, as core
   takes no run otherwise: its `live` targets and the policy keep it from the other calls.
3. `savedPermission` is the `holdPermission` of the changes that the run makes. It locks the counts of
   [the access that the run was given](#what-a-run-may-use) and compares them.

### How a run of saved tasks is carried out

`openSavedHost` in `src/durable/host/open.ts` opens durable runs whose arguments are those of saved tasks, for the
queue of live runs and that of tests. Only the [opening of a server of saved tasks](#opening-of-a-server-of-saved-tasks)
opens it. It has the one body of
[all durable runs](#evaluated-runs), and a launch has either this way to prepare a run or that of `openDurableHost`.
`src/saved/host/` prepares them:

1. **What the run was asked** is in the argument, but for a test of a saved case, whose case is read for that. A run
   that is marked as interrupted does not need it. One that has saved steps needs nothing else, and ends by them even
   if its admission, its tasks or its settings are gone. A case that the database refuses to give ends its run as
   `internal`, with a line in the log.
2. **Its admission** is compared with the argument, the workflow included. A run without one, one that differs and one
   that is to be deleted end here. A run of a workflow [is entered there](#what-a-run-occupies-of-its-workflow) in the
   same transaction. One that a schedule started too late or too early ends here as succeeded, with an empty result: it
   has no step, asks no connection for its tools and begins no task. The history shows it as skipped.
3. **Its tasks** are loaded.

One process reads for one run at a time, as the saved versions of one can take 96 MiB. A database that is away is
waited for. What is wrong with one run ends that run alone, with a code for whoever sees it. Its line in the log has the
kind of [damage](#what-a-run-of-saved-versions-was-made-from) in `damage`, unless the argument does not open:

| Code                                      | Damage                                                                                               |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `record_key_missing`, `record_unreadable` | The argument does not open.                                                                          |
| `run_unsupported`                         | `unknown_driver`, `unknown_abi` and `other_tool`.                                                    |
| `run_damaged`                             | Any other, and `not_admitted`, `deletion_planned`, `workflow_mismatch` and `no_place` of the second. |

The engine calls a task by its ID, a tool of a connection by `<connection ID>/<tool>` and only the server's own tools by
a name, so a run goes on when anything is renamed, and no two things have one name there. People and models are told the
names that the run was admitted with: `calledIn` in `src/durable/admission/called.ts` puts them in the place of the IDs,
for the journal in the steps that it saves, and for `runConnections` in what a driver says of its tools and their
errors. The connections are those of [the live settings](#installation-of-what-is-live), given by `installGuarded`,
whose drivers [ask before each request](#a-check-before-each-request), and the host takes no others. A call waits while its
connection is installed anew. One whose connection was removed, lost its secret or cannot be built fails at once, as an
access that was withdrawn does, and the task can go on.

Its inference tasks [ask models](#requests-to-models) by the code that `openDurableHost` has for that, with the inference
driver that the host is given, which whoever opened it closes last. A charge has the ID of the task, and its
version as the revision. A live run may spend what its limits leave it. A test spends the grant of exactly the task, the
version, the provider and the model. Without one the task fails with `unavailable`, and nothing is stored, charged or
sent for the request.

A run that a poll started holds the leases that the poll won for it, as if it had won them itself: every change and
every check before a request requires them, `lease/release` gives them back, and nothing claims them again. A lease of
them that was lost by then is an error of that call.

### What a run occupies of its workflow

Admission gives a run of a workflow a row in `quasit_workflow_occupancy`, as `queued`. `src/saved/occupancy/` keeps it
from there. A test, a task that somebody ran and a notice of a failure are of no workflow, and have none.

A run that has saved nothing is entered [as its admission is compared](#how-a-run-of-saved-tasks-is-carried-out), and a
run of a schedule is [told there whether it runs](#decisions-of-schedules): its row becomes `running`. A run that was
entered already goes on in that row. One that nobody gave a row is damaged, as `no_place`.

The row ends once the library has an end for the run, whichever, and nothing of the run goes on in this process, which
`isUnderWay` tells. So a run that was cancelled keeps its workflow busy until its last tool has let go. This is looked
at whenever an attempt at a run has ended, whenever a request to cancel one was decided, and about once a second, since
the library also cancels a run in its queue whose time is over and tells nobody. What fails is told to the log once, as
`occupancy_unavailable`, and tried again. A close does not wait for it, as the next launch does it.

A run that is cancelled by [a request](#requests-to-cancel) while an attempt at it goes on becomes `draining` in the
transaction that cancels it, so that no other run starts beside what it still does, even where runs may overlap. One
that waits in the queue has nothing to end. One that the library cancels by itself, as for `cancel` of the runs or for
its time, stays `running` until nothing of it goes on.

Before the library is launched nothing of an earlier process goes on any more. `takeOver` then makes the open rows of
runs those of the unfinished runs of this [`engineEpoch`](#durable-runs) that ever had one. First it ends the rows of the
runs that have ended and of those of another epoch, which this process never executes. They stay in the library as they
are, and get a row again once a server of their epoch takes over, as after an upgrade that did not work. Each row that
`takeOver` adds is `queued`, in the next `generation`: for a run whose row was ended so, and for one that the launch
returns to the queue, whose row ends at that. So both count as waiting until they are entered again, if they are: a run
that has saved steps only ends by them. A launch that comes after one that came to nothing changes nothing more.

A launch that [holds the runs](#held-runs) takes over too. Otherwise a start could find the workflow of a waiting run
free, and the next launch would carry out both.

Every transaction here locks the workflow before the run. The changes of a run wait for its row while they hold
what an activation waits for, and an activation has the workflow.

### What a run may use

`runTerms` in `src/saved/admit/` works out what a run of saved tasks may use, before it is admitted. It reads nothing
and goes by IDs alone: it is given the tasks of the snapshot under the settings, the tasks of the
evidence that the run rests on, and the counts that `authorityRows` reads by `authorityKeys`. Its terms have the tasks
that the root leads to, with their products and bindings; the connections that the run may call, each with where it
leads, its header and its account, but neither its name nor that of its secret; the counts of that access; the models
that may be paid for; and the limits. Otherwise it is `refused`, by IDs. What the tasks, the settings or the secrets
lack is answered first and alone. Only then come the products that are not those of the check (`not_checked`), which
the proof of the run would refuse, what the policy refuses, what a test asked for and the counts. A live run is given
the tasks of `coveringCheck`, and none if [no one check](#checks-of-live-code-after-a-release) is of all that it reaches.

A live run asks for all that it leads to, is refused if any of that may not be used, and pays for the models that its
products name. A test says what it calls itself, and pays only for what it was granted. Any other tool has
`allowed: false` in its terms and needs no account and no grant, as the run never calls it. That never means that the
settings or the policy refuse the tool, since then there are no terms. So the terms of a test do not say whether a live
run could use what the test left out.

Of the server's own tools a test may ask only for those with [a private state](src/engine/tools/private/state.ts). Any
other is refused as `no_private_state`, unless the test is given an answer for it instead.

The settings say which grant of a tool counts: that of all tools where they say `all`, else that of the tool. The other
one never stands in for it. An access that was taken away and given again has another count, though the settings read
the same. So under its lock the admission compares that the selection is still the one that was read, that the count
of each connection and of each grant is as it was and not revoked, and that each secret in use still has a value: one
that is set or deleted by its own route moves no count.

### What a test of a saved case shows

`verdictOf` in `src/saved/tested/` says what came of a test of a saved case, from the case in the version that the test
was admitted with and from the [steps that it saved](#the-saved-steps-of-one-run). `testedCase` reads both, and holds
what is kept beside the run in the clear to what is sealed in its argument. The first row that holds is the verdict.

| Verdict      | Reason           | When                                                                                      |
| ------------ | ---------------- | ----------------------------------------------------------------------------------------- |
| `pending`    |                  | The run has not ended                                                                     |
| `incomplete` | `steps`          | Steps are missing, do not agree or are more than are read                                 |
| `incomplete` | `missed_answer`  | The case has recorded answers for the target of a call, and none of them is for its input |
| `incomplete` | `real_call`      | A call may have left the run                                                              |
| `incomplete` | `model_request`  | An inference task ran, also the run's own, whether the test may ask its model or not      |
| `incomplete` | `uncovered_call` | A call is `private` or `refused`                                                          |
| `failed`     | `run_failed`     | The run did not succeed                                                                   |
| `failed`     | `other_output`   | The case expects an output, and that of the run is another                                |
| `passed`     |                  | None of these                                                                             |

With it goes each call that is saved: its path, the name of its target, whether an answer was missed, and its mode.
It comes from how the call ended:

| Mode       | What answered the call                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------- |
| `pinned`   | The recorded answer for its input                                                               |
| `mocked`   | The fixed answer                                                                                |
| `ran`      | The task itself, as a part of the run                                                           |
| `rejected` | The contract of its target, which does not take the input, in a test as in any run              |
| `live`     | The tool itself, outside of the run, also if its answer was lost                                |
| `private`  | One of the server's own tools, on the state of the run alone, which is not what it finds live   |
| `refused`  | Nothing: the test may not make the call, or it ended otherwise than with the answer of the case |

A tool that the test may not call is refused before its contract is asked, whatever the input. A missed answer counts
whatever stood in for it, but for a contract. Two outputs are the same if they are the same input for a recorded answer,
so the order of their keys counts.

## Starts of runs of saved tasks

`src/saved/start/` admits a run of saved tasks for each thing that starts one: somebody who asks for a task, for a
workflow or for a test, the schedule of a workflow, a poll and a failure.
[The schedules](#schedules-of-saved-workflows) call it, and so do [the polls](#how-a-poll-is-carried-out) and the API of
saved tasks. Whoever calls it has to open
[what takes the runs](#how-a-run-of-saved-tasks-is-carried-out) that it queues first, also if the runs are then held:
nothing is admitted before, since only then do the unfinished runs have
[their workflows](#what-a-run-occupies-of-its-workflow). There are two steps.

`prepareStart` comes outside any transaction and writes nothing. It reads what is live, works out
[the terms](#what-a-run-may-use), checks the input against the schema of the task, and seals the argument. What the
settings, the tasks or the caller are to blame for is refused here, by IDs. A disabled workflow is started for who asks
for it, and by nothing else. `admitStart` comes in a transaction of `inTransaction`, in this order:

1. It locks the workspace. What is live has to be the activation that the run was prepared for.
2. The evidence of a test must not have expired, and must be of what is in force.
3. It locks the workflow, if there is one, which has to do what it did.
4. The count of each access has to be the same and not revoked, and each secret in use has to have a value.
5. Nothing that the run uses may be closed by a change that is being installed.
6. For who asks for a workflow, nothing may occupy it. For who asks for anything, fewer than 1,000 live runs, or 100
   tests, of the epoch may be unfinished.
7. It writes the admission, then what occupies the workflow if somebody asked for it, and then queues the run.

Before the last of these nothing is written, so a caller can commit what it decided itself when the run is not
admitted. What fails in the last one rejects, and has to roll all of it back. `changed` says that the first step has to
be made again, which then admits the run or names what refuses it. Nobody gets a run queued of what was live before.

A test is queued apart, in `test-runs`, occupies no workflow, and rests on a check of its own that has the
[digests](src/saved/admit/test-digests.ts) of what it may do and of its answers. [One function](src/saved/admit/test-scope.ts)
makes them for the check and for the start, which is refused as `other_test` where they differ.

An answer that a test is given is `recorded` for one input or a `mock` for any. A call gets the one that was recorded for
its very input, where the order of the members and the sign of a zero count too, or else the `mock`, in whatever order
they are. Two `mock` answers for one target are refused, as are two that were recorded for the very same input. A saved
case can have two of the latter if their answers are equal too. The argument has each of the server's own tools that the
tasks bind, whether the test may call it or not, so that an answer can be held to its contract. Of a tool of a
connection it has none: what its binding expects is in the version of the task, which the selectors name.

`requestStart` makes both steps for somebody who asks, with a receipt as for
[a change of the settings](#changes-of-the-settings-of-saved-tasks). The same request answers the same run, also when
the server was lost before it answered. It is prepared three times at most. A refusal is not kept, so the same request
can start the run later. Who asked is kept in `quasit_run_admission` alone: it is not in the argument, in the
attributes that the library lists runs by, or in any error.

`slotOf` gives a prepared run to the stores of polls and of schedules, which decide about it themselves. They also say
what occupies the workflow. A run that waits for a gate that [may never open](#installation-of-what-is-live) is
`unavailable` to them. A poll with items is then `refused` and keeps its cursor, so that its items come again.
`notificationOf` prepares and queues the run that tells of a failure for
[the decision of its notice](#notices-of-failures).

## Changes of the settings of saved tasks

The settings of saved tasks are the workflows, the connections and the rules for every run. They are stored as one
version that never changes, and an activation makes one version live together with a snapshot of the tasks.
`src/saved/activate/` changes them: `acceptOperation` reads a request, and `operate` carries it out. Only the
[operations on saved tasks](#api-of-saved-tasks-and-cases) call them, and a server with a workspace goes by
[its own settings](#settings).

A request has up to 200 changes, each of another thing, and names the activation that its sender saw:

| Change                                            | What it does                                                          |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `setWorkflow`, `switchWorkflow`, `removeWorkflow` | Writes all of a workflow, switches it on or off, or takes it out.     |
| `setConnection`, `removeConnection`               | Writes all of a connection with its account and tools, or removes it. |
| `setSecret`, `deleteSecret`                       | Gives a secret a new value and says whose it is, or deletes it.       |
| `setServer`                                       | Writes the limits, what is kept, the sessions and the failure task.   |

The `setId` of a workflow is that of one of the [sets](#saved-tasks-and-cases), which tasks are in too, and it is in the
default set without one. One that is not there is rejected as `workflow_set`. Nothing that a workflow does goes by its
set, and no two workflows of a set have one name, letter case ignored. The settings of a server with a workspace have a
[`folder`](#settings) instead.

The value of a secret has at most 8,192 characters, settings have at most 1 MiB, and `maxBytes` is at most the
67,108,864 that a durable run can have. A request is told apart by its ID like a save, and its receipt is bound to the
values of its secrets by a keyed digest.

- `configure` may do all of it. It is rejected if a workflow that is enabled, or the failure task, would be broken
  that is not broken now, or would be broken in another way. What one of them reaches anew is checked first. Another
  schedule, interval or overlap reaches nothing anew. While a task is not prepared for this server, or a built-in tool
  is missing, a workflow that needs it keeps its connections, access and input, since nobody would check another one
  when that ends. A failure task has to be one that can take a notice.
- `restrict` may only take away: switch off, remove, take tools from a connection, delete a secret, lower a limit,
  or renew a secret for the same known account. This is told from the two settings alone, so it needs no server and
  no check, and it can leave workflows blocked. Any other difference is rejected as `not_a_restriction`, whatever
  else is in the request.

An account is the operator's own name for whose credential a secret is. It can only be given with the value. A
connection whose account is `null` may not be used. Another account is another access, and a new value of the same
account is none. A connection is not asked for its tools while only a proposal leads it where it does. So to move one
that an enabled workflow uses, switch the workflow off, move the connection, and switch the workflow on again.

### Order of a change

1. A decision locks the workspace. It refuses another installation, another epoch and who may not change settings,
   answers what the receipt of the ID says, and then compares the activation and the owner that the sender saw.
2. Outside any decision the change is made to a copy of the settings, compared with what is live, checked where it
   has to be, and its secrets are sealed. The draft is not read.
3. `resourceGates()` closes each connection and workflow that is affected, and every admission if the rules for all
   runs change. A connection has something to install while it has a known account and a value for its secret, and a
   workflow for as long as it is there. That the gate of a workflow opens does not say that it may start: whoever
   admits a run has to look at whether it is switched on, whether its task has a product and what it may use, as
   [the start of a run](#starts-of-runs-of-saved-tasks) does.
4. A second decision locks the workspace, then the counters of the workflows, of the access and of the secrets. It
   asks again all that step 1 asked, whether the same secrets have a value, whether the context is the one
   that it was decided in and whether the decision is younger than ten minutes.
5. It stores the secrets, the settings, the evidence, the activation, the counters, what is live and the receipt.
6. The gates are told that it was committed, or that nothing was changed. After an `UnknownCommitError` they are told
   nothing and stay shut, and the next owner learns the outcome by the same command.
7. What was closed is [installed](#installation-of-what-is-live). The answer to the change does not wait for that.

Of two changes that saw the same activation one is made, and the other one is a `conflict`.

### Installation of what is live

`installLive` in `src/saved/install/` holds the connections of the live settings, by their IDs, and the gates over
them. Only the [opening of a server of saved tasks](#opening-of-a-server-of-saved-tasks) calls it. It gets `decide`
of the stores that hold the lock, and a change gets its `gates`. So does a publication, which closes workflows
alone.

- **At the start** it reads what is live in a decision, with the credentials stored beside it, and opens the rules for
  all runs, every workflow that is there and every connection that may be used. Until then all is shut. Nothing about
  an installation is stored. So a process that ended between a commit and its installation leaves nothing to repair:
  the next one opens what it finds live.
- **After a commit** it reads what is live again, builds the connections that the change closed and opens them.
  Workflows and the rules for all runs have nothing to build and open without that read. All that the change did not
  close keeps its connection, its leases and its readiness. A connection that is only renamed is not built again.
- **After a rollback** what was ready before is ready again, but nothing that was prepared before on what the
  change closed can start. What an earlier change left shut is then installed.
- **After a lost commit** the gates stay shut. The process has lost the lock for good and ends, and the next owner
  opens what is live. It takes the lock only once the database has ended the session before, and with it the
  transaction, so by then the change is stored or never will be.

`prepare` takes the IDs of all gates that a piece of work depends on. It answers nothing while one of them is shut,
and else holds their connections until it is released. `start` starts the work once, unless one of the gates was
closed since.

A connection that cannot be built, because its credential does not decrypt or its driver refuses it, stays shut while
its neighbours open. `state` names it by its ID with a code. It is tried again when a change closes it and when
`retry` is called. Building a connection contacts no server. Where what is live cannot be read after a commit, `state`
says so, and it is read again every 30 seconds for as long as a connection is shut for it.

"Switched off" means that nothing more starts. From the moment a change is being stored, no work starts on what it
takes away. Work that has started goes on with the connection that it holds, and can send further requests on it. So
each request has to be prepared and started on its own if none is to leave after the change. Durable runs
[do so](#a-check-before-each-request), on what `installGuarded` installs: its drivers send nothing that was not checked.
`lease` holds connections whatever their gates are, and `isAbsent` says of a gate that waiting for it is of no use, since
what it stands for is not live or cannot be built. A request that has already left is neither recalled nor repeated: its server
may still carry it out with the old credential, and its answer is taken. The old connection is closed once the last
work that holds it releases it, and neither the change nor the new connection waits for that.

`close` starts and opens nothing more and closes every connection. Call it once the work has ended, and at once when
the lock is lost.

### What a change stores

| Table                      | What it holds                                                                          |
| -------------------------- | -------------------------------------------------------------------------------------- |
| `quasit_settings_version`  | The settings as JSON with `form` 1. The first version has no bytes.                    |
| `quasit_secrets`           | The value of each secret, sealed under its name.                                       |
| `quasit_secret_generation` | How often a secret was given a value or deleted, and whether it is deleted.            |
| `quasit_authority`         | How often the access of a connection or of one tool has changed, and whether it holds. |
| `quasit_workflow_guard`    | How often what a workflow does and when it fires have changed, and since when.         |
| `quasit_validation`        | Why the change was allowed, with the scope `operation`.                                |
| `quasit_activation`        | What became live after what, by whom and when.                                         |
| `quasit_command_receipt`   | The operation `operate`, and what its sender was told, as JSON with `form` 1.          |

- Counters only go up, and their rows stay when what they count is gone. So nothing that was decided about a
  workflow or an access holds again because it looks as it did before.
- `quasit_authority` has a row for each tool that was granted by its name, and one for all tools of a connection. Once
  a list of tools becomes `all`, the rows of its tools say that they are revoked, though they may be called. So
  whoever admits a run has to read the row for all tools beside that of the tool, and that of the connection.
- A new value of a secret alone keeps the version of the settings, and moves only the counter of the secret.
- The evidence of a change is JSON with `operation` 1, which `decide/evidence.ts` describes. It names the rule, what was
  taken away, added and checked, and the IDs of what was left blocked, without the reasons. It is never read as the
  evidence of a check, nor is that as this. The database holds an activation by an operator to evidence of the scope
  `operation`, and every other to `full`.
- Nobody is told a value of a secret, and none is in the settings, the evidence, the receipt or an error.

## Reviews of saved tasks

A review is what one actor looked at and accepted before other code becomes live: a saved draft to publish, or what
an earlier activation made live to roll back to. `src/saved/review/` opens, examines and acknowledges one.
`src/saved/publish/` decides under the lock whether it still allows what it was made for, and makes its candidate live.
Only the [operations on saved tasks](#api-of-saved-tasks-and-cases) call them.

### Order of a review

1. `acceptReview` reads the request, and `openReview` freezes the selection in one decision with the receipt. For a
   publication that is the draft as it is then, with its sequence. For a rollback it is the snapshot of the
   activation that is named. Both stand beside the settings that are live now. `draftSeq` lets a sender insist on
   one draft. Sending the command again gives the same review, and says whether it is still open.
2. `examineReview` has the whole candidate checked, whatever the draft is by then. It answers the members that
   differ with their fields, the unchanged tasks that call a changed one, how each case ended that was asked for, the
   cases of changed tasks that were not, and what has to be accepted. It also judges the workflows and the failure
   task under the settings that are live, as a change of the settings does: which would do something else, what the
   candidate newly breaks, and what was blocked before and stays so.
3. With nothing found, nothing newly broken and every case that was asked for passed, one decision looks at all of it
   again and finishes the review. Otherwise it stays open as `unfinished`, and can be examined again. A check that
   found nothing wrong is kept with the review, so a later look checks again only if that no longer holds. Before it
   checks anything, each look compares what the last decision compares, though without the lock, and answers
   `conflict` where that would. So nothing is checked for a review that something contradicts already.
4. `acknowledge` takes the IDs of what the review requires: each tool that could not be asked and was only checked
   against an assumed interface. A finding, a broken workflow or a case without a pass is never among them.
5. `acceptPublication` reads the command to publish or to roll back, with a message that may be empty and has at
   most 65,536 bytes. `publish` [carries it out](#order-of-a-publication).

Once something became live by a review, it is never over. Opening it again, examining it and acknowledging then name
the activation that came of it, and another command that goes by it is a `conflict`.

### Order of a publication

A rollback goes the same way. It makes the code of an earlier activation live beside the settings of now.

1. `readBasis` reads what the review rests on, which never changes, and `selectReviewed` decides whether it still
   allows the command. Whatever it does not allow is answered here, before anything is closed.
2. Outside any decision the workflows are judged again, which says which of them do something else with the candidate.
   Just [their gates](#installation-of-what-is-live) close. They open again like those of a change of the settings.
3. A second decision locks the workspace and selects again, by what is so then. It compares the names of the secrets
   that have a value, and locks the counters of the workflows. The judgement is not made again: the snapshots and the
   settings that it rests on never change, and what is live, the context and these names were just compared.
4. It stores the receipt, the activation, the counters, what is live with the sequence of the code, and the result.
   The activation names the review, its actor and the message, and has the evidence that the review was finished with.
   The draft, the settings, the secrets and the work that has started are left alone. After an `UnknownCommitError`
   the same command tells the next owner what became of it.

Of two commands that go by what is live now one is carried out, be it a publication, a rollback or a change of the
settings. The other one is a `conflict`.

### The result of a case

`caseResultsFrom` in `src/saved/tested/` gives a review the [verdict](#what-a-test-of-a-saved-case-shows) on the last
test of each case that it asks for. Only an exact replay counts, which may really do nothing, of the version that the
candidate has. The last one is that with the latest `admitted_at`, and of several the one with the highest run ID. If it
did not pass, has not ended or goes, no earlier one stands in for it. A test without a verdict is one without a result.

The test may have been of another snapshot. It counts if the case, and every task that the run reached, has the same
version, digest, driver and product in the candidate. The context of its check is in the evidence whose checksum
is sealed in the run. Without the digests of what the test may do and is given, its `contextId` is that of a review in
the same context, and has to be the one of this review. So a change of the settings, of a connection or of a grant
asks for a new test. A finished review keeps the ID of the run, also once the run is deleted.

### What the last decision compares

It locks the workspace, asks whether the actor may publish, and asks for the receipt. Only without one it reads the
review and the clock, the context, the snapshot of the activation to go back to, and the stamps of the draft.

| Answer      | When                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------- |
| `ready`     | The candidate may become live, beside the settings that are live. `publish` never answers this.      |
| `completed` | The command was carried out. The result is that of then, and the heads are those of now.             |
| `pending`   | The command was begun and has no result yet.                                                         |
| `conflict`  | The `reason` is what differs: what is live, the target, the context, an item that was not accepted.  |
| `conflict`  | `edited`: a save touched something that the review rests on. `replaced`: one replaced all the draft. |
| `conflict`  | `validation`: what the check looked at was prepared otherwise than this server prepares it.          |
| `refused`   | `unauthorized`: the actor may not publish. Nothing else is said of the command then.                 |
| `refused`   | `expired`: the window of the command has closed, and it has no receipt.                              |
| `refused`   | `conflict`, `invalid`: the ID was used for another command, or was not issued to this actor.         |
| `refused`   | `not_found`: the review never was, is over or is another actor's, without a word of which.           |
| `refused`   | `unfinished`: nothing was read that this review was finished with, and mostly it is not finished.    |

A review rests on every member that it changes, a case under the old and the new name and a task with all its cases, on
the owners of the cases that it shows or that ran, and on the callers that it shows. An edit that is undone is a
conflict all the same. Any other save is none, a broken one included. A rollback looks at no draft.

### What a review stores

`quasit_review` has a row for each review. Its selection is written when it is opened, its basis once when it is
finished, and what was accepted is only added to. Its evidence can be there before the basis and be replaced until
then. The basis is JSON with `review` 1 and a checksum over it and the selection, and has at most 16 MiB. Of what was
blocked before it has only the IDs of the workflows, and null for the failure task. `quasit_activation` names the
review of each publication and each rollback, which the database holds to the same operation, snapshot, settings and
evidence of a finished review, and each review to one.

A review holds its snapshot for an hour, or until the evidence of its check expires if that is before. It ends when
its row is deleted, which `removeExpiredReviews` does at each opening and before
[evidence and snapshots go](#what-is-deleted-again). One that an activation used keeps its row, and so its snapshot, for
good. Whoever deletes stamps of the draft calls it first, and keeps every stamp above the lowest
`draft_seq` of the reviews without an activation. Nothing deletes stamps yet.

## Checks of live code after a release

A live run rests on a full check of exact products. A server with another ABI for a driver prepares the same live
tasks to other products, which nobody has checked, so no run that reaches one is allowed. `recheckLive` in
`src/saved/recheck/` has all of the unchanged live code checked again under the settings that are live, and accepts
that check for the publication or the rollback that made the code live. Only the
[opening of a server of saved tasks](#opening-of-a-server-of-saved-tasks) calls it. It changes neither what is live
nor the draft, a review or a count, and what a run may use is still up to the settings of its activation.

| Answer     | When                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| `accepted` | Runs can rest on the check that it names, accepted now or before. Of two at once the first one counts. |
| `unneeded` | The check of the publication is of all that is live, or nothing was ever published.                    |
| `changed`  | Something else is so than what the check was made for. Ask again.                                      |
| `refused`  | Nothing was accepted. Each of `refusals` has a code, and the task if one is at fault alone.            |

The check is accepted as a whole. So one task with a finding keeps every run refused that reaches a task prepared
otherwise, also a run that does not reach the broken one, unless a check that was accepted earlier is of all that the
run reaches.

| Code                  | What is wrong                                                   | What ends it                   |
| --------------------- | --------------------------------------------------------------- | ------------------------------ |
| `busy`, `timeout`     | No check was made in time, so nothing is known of the tasks.    | Time: ask again.               |
| `exited`, `failed`    | What prepares or checks them failed, as any reason not listed.  | Mostly time: ask again.        |
| `check_failed`        | No reason is known. `onFailure` of the checks hears the cause.  | Maybe time.                    |
| `damaged_record`      | Something stored is gone or cannot be read.                     | Not time.                      |
| Any `…_too_large`     | The code or the report is over a limit.                         | An author.                     |
| `unauthorized`        | The `actor` may not have selections checked.                    | The rules that the server has. |
| `unverified_task`     | A tool's interface is not known, or its product cannot be read. | The connection, or an author.  |
| `unacknowledged_edge` | It was checked against an interface that nobody accepted.       | The connection, or an author.  |
| `missing_tool`        | The connection says that it has no such tool.                   | The connection, or an author.  |
| `broken_link`         | A connection, a task or a tool that it calls is gone.           | The connection, or an author.  |
| `incompatible`        | A tool is not as the task expects, or its bindings disagree.    | The connection, or an author.  |
| `blocked_task`        | A task that it calls cannot be used.                            | What helps that task.          |
| `changed_product`     | It has other bytes than an earlier check saw, for the same ABI. | An author.                     |
| Any other finding     | The content is at fault.                                        | An author.                     |

An `unacknowledged_edge` is a tool that could not be asked for, and that the publication was not reviewed with so: not
with this interface, or not while the connection led to this address. An author helps with other code, which has to be
published. A connection helps once it answers again or is set right, with nothing published. Ask again then, and not in
a loop: the evidence of each check that finds nothing wrong is kept for a day after it expired, so for about 25 hours,
also if the check is refused as `unacknowledged_edge`.

If the answer of the `COMMIT` is lost, it rejects as any decision does, and the next call tells what was accepted.

`quasit_abi_recheck` has a row for each publication and set of products. The row keeps the evidence, since the runs that
it admitted are held to it for as long as they are kept. `coveringCheck` answers the one check that a live run rests
on: that of the publication if it is of every product that the run reaches, or else one that was accepted for that
publication and is. It never puts two together, and a full check that nobody accepted counts for nothing.

## Progress of polls

`src/store/polls/` keeps how far a source was read, and decides every poll once.
[What carries out a poll](#how-a-poll-is-carried-out) calls it in a [server of saved
tasks](#opening-of-a-server-of-saved-tasks). The [workflows](#workflows) that are served keep their cursor in the
trigger store as before. It has two tables:

| Table                 | What it holds                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| `quasit_cursor`       | For each source of a workflow its cursor, the stream that the cursor belongs to and a revision.     |
| `quasit_poll_attempt` | Every poll that was reserved: what asked for it, all that it was decided to do and what came of it. |

An attempt is [deleted](#what-is-deleted-again) once it was decided and let go of its workflow 30 days ago.
`reservePoll` would then reserve its ID as a new one. Nobody asks for that: a timer makes another ID each time, and a
command whose receipt is gone is refused before.

Cursors and streams are JSON with `form` 1, of up to 1 MiB each. A poll also has a row in `quasit_workflow_occupancy`
for as long as it keeps other starts of its workflow out, and one that fails or whose target is refused begins a failure
in `quasit_failure_episode`.

Every function but `reconcilePolls`, `holdPoll`, `deleteOldPolls` and those that only read takes the session of one
`decide`, and locks the workspace, then the workflow. `decideAttempt`, `requestStop` and the transaction of
`reconcilePolls` for each poll then lock the poll. `holdPoll` locks the poll alone. `deleteOldPolls` locks only the polls
that it deletes, and passes over those that are locked already. `lastPolls`, `workflowPolls` and `readBindings` only
read, each for many workflows at once, and lock nothing, and neither does `readPoll`.

1. `reservePoll` stores the poll under the ID of its decision. It is refused if the workflow changed since it was last
   seen, may not poll or is busy. While its timer is off, only a poll that a command asked for goes ahead. Only
   `reserved`, once it is committed, lets the caller begin. Asked again, it answers how the poll stands, also if the
   workflow changed since. A command has its receipt stored just before the poll, in the same transaction.
2. `decideAttempt` stores in one transaction what the poll came to: the cursor, the time, the failure that begins or
   ends, the run and who occupies the workflow. It answers `pending`, and writes nothing, until the source has ended or
   while the target cannot start. Only a checked failure is stored before the source has ended, and then the workflow
   stays occupied until the source has ended or is known to be lost. Asked again, it answers what was decided.
3. `requestStop` records that a poll is to stop. Whatever is known of its end later, it is `cancelled`.
4. `chooseCursor` keeps or clears the cursor of a source that changed, as an operator chose. `decideCursor` in
   `src/saved/polls/choice/` calls it, in one transaction with the receipt of the request. `reservePoll` answers
   `unconfirmed` until then. Without a cursor there is nothing to confirm. It is also `unconfirmed` while something of
   the stream cannot be proven, such as its account. No choice helps then, only the proof.
5. `holdPoll` tells [local writes](#local-writes) whether a change still belongs to its poll. It locks the poll's row,
   so a decision and a stop wait for the change.
6. `reconcilePolls` lets go of the polls that an earlier server left. One that was not decided becomes `interrupted`,
   also if it was to stop. It tells them by `owner_generation` in `quasit_workspace`, which the opening of a server
   raises once, by `takeInstallation`. Every server has to let go of them before it reserves a poll.

### How a poll is carried out

`savedPolls` in `src/saved/polls/` carries out one poll of a saved workflow for each `decisionId` that it is asked for.
[A timer](#when-a-workflow-is-polled) asks it, and so does `requestPoll` in `command/` for whoever sends a request. `requestPoll` asks the receipts first, so that a request that was carried out is told of its
poll also while what is live cannot be read. It asks them again as the poll is reserved, and answers once that is done,
which `begun` tells. The receipt has the ID of the poll. The run that such a poll starts is admitted with who sent the
request.

1. **The workflow** is worked out from what is live, before each transaction and again in it if something else is live by
   then. A source that [may not run](#what-a-run-may-use) or declares no array `items` cannot be polled. Nor can one
   whose connections are being installed, until that is done.
2. **The poll is reserved**, unless it was stopped before. If nobody knows whether that was committed, the lock of the
   database is lost with it, and the source is not asked. The next server lets go of a reservation that arrived.
3. **The source** is evaluated, with the settings of the producer and the cursor as its input. It is not a run: nothing
   it does is recorded, it is in no history, and nobody evaluates it a second time. What it does passes
   [the same checks](#a-check-before-each-request) as what a run does, with the poll as the owner: each request, each
   [local write](#local-writes) and each charge for a [model](#requests-to-models). Its time is that of the limits of its
   task, in which a database that is away as its tasks are read is waited for. If a request finds its connection being
   replaced, the source is stopped and the poll is `superseded`. One that finds the new one installed goes on with that.
4. **The poll is decided**, and its run queued in the same transaction by [`slotOf`](#starts-of-runs-of-saved-tasks) with
   the items and the leases that the source holds. A failure is decided as soon as it is known. The workflow is then free
   once nothing of the source goes on. Until a target that is being installed is ready, the decision is asked for twice
   a second for 30 seconds, and so is one that fails. The run has the same ID each time. The source is not asked again.

If the decision still fails after that, the workflow stays occupied until `reconcilePolls`, and the log says `poll not
decided`. It also says so if nobody knows whether the decision was committed, since the lock of the database is lost
with it, or if the lock was lost before, after which nothing is tried again. Each poll that is known to be decided has the one line `poll ended`, with the workflow, the outcome, the code
of a failure and the ID of the run. `stop` records that a poll is to stop and ends its source. `close` does so for all
of them, and resolves once nothing of them goes on, however long a tool takes to let go. Whoever asks for a `stop` waits
for it, since `close` does not.

Each source of a workflow has a cursor of its own, which belongs to the stream that it was read from. When one of these
changes, the next poll is `unconfirmed` until an operator chooses whether to keep the cursor:

| Evidence              | What it is made from                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `account`             | The ID and the account of each connection that the source uses.                                                                       |
| `destination`         | The ID, the driver and the address of each of them.                                                                                   |
| `sourceClosureDigest` | What is written and prepared of the source and of each task that it can reach, and those connections with the header of their secret. |
| `format`              | The ABI that the source was built for.                                                                                                |
| `contract`            | The output schema of the source.                                                                                                      |
| `settingsDigest`      | The settings of the producer.                                                                                                         |

What is written of a task is its code or prompt, its options, its description, both of its schemas, its limits and its
tools, so a change of any of these gives up the cursor too.

A new name of a task, a connection or the workflow changes none of this, and neither does another value of a secret for
the same account. They do not give up a cursor. What both tasks execute and are given, and the counts of their access, are the
`binding` instead: a change of it while a poll goes on supersedes that poll, and keeps the cursor.

### When a workflow is polled

`openPolls` in `src/saved/polls/` lets go of the polls of an earlier server, and then polls each workflow that is live,
switched on and has a source. It rejects, and polls nothing, if it cannot let go of them, and
[the server](#order-of-the-opening) then tries again. It has one loop, as [the schedules](#schedules-of-saved-workflows)
do. A look comes when the next poll is due, when `look` tells of a change, and after ten seconds at the latest.

A workflow is polled every `everyMs`, from when one poll is asked for to when the next one is. No change of the system
clock moves that, and what was missed is not made up for.

- A timer that this process has not seen yet counts from its own last poll, by the clock of the database. So a server
  that starts again and again does not poll each time. Without such a poll it is due at once. An `interrupted` poll
  counts. A `cancelled` one does not, since a server that stops cancels polls whose source it never asked, and neither
  does one that is stored as begun in the future, by a clock that was put right since.
- At most 20 polls of timers are prepared and reserved at once, since they share the one session of the database with
  everything else that decides. What is due beyond that stays due. The one that has been due the longest is asked for as
  soon as another is reserved or refused. So a source that waits keeps no other from its turn, and nothing bounds how
  many wait. A poll that somebody asks for needs no such place.
- A change of the source, its settings, the interval or the target that is started, and switching the workflow on, make
  another timer. Any other change leaves the time as it is.
- A time at which the workflow is busy, also with its own last poll, is skipped. The next one is a whole interval later.
  While a poll is only being prepared, a time that comes, also that of a new timer, waits for what comes of it: it is
  skipped if the poll is reserved or the workflow is busy, and asked for if the poll is refused for another reason.
- A poll that cannot begin for another reason is asked for again ten seconds after it was asked for, or after `everyMs`
  if that is shorter. `look` makes it due at once, also if it is called while the poll is prepared, and never later than
  it was. It is due at once as well if it was refused since something else was live by then.

Beside what is logged of each poll that began, the log says what did not:

| `msg`            | What it says                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| `poll skipped`   | The workflow was `busy` when it was to be polled.                                                                   |
| `poll refused`   | The workflow cannot be polled: it is `unavailable`, or its cursor is `unconfirmed`. Said when the `reason` changes. |
| `polls not read` | What is live cannot be read, which is tried again every second. Said once.                                          |

The same reason is told anew for another timer, and after a poll took place. Open it with the lock of the database, after
the installation of what is live and the host of the runs, and close it before them. `close` asks for nothing more, stops
the polls that go on and resolves once nothing of them does.

## Decisions of schedules

`src/store/schedules/` decides every slot of a schedule once, which is a time that its expression names. Only [the
schedules of saved workflows](#schedules-of-saved-workflows) and [the entry of a
run](#what-a-run-occupies-of-its-workflow) call it, in a [server of saved tasks](#serve-saved-tasks). The
[workflows](#workflows) of a workspace keep the next time of a schedule in memory, and store nothing of it. It has two tables, and
`discarded_through` in `quasit_workflow_guard`, up to which slots were given up:

| Table                      | What it holds                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| `quasit_schedule_decision` | For each timer that a workflow had its latest decision: `admitted`, `busy`, `refused`.   |
| `quasit_schedule_start`    | For each run that a schedule started its slot, and what it was told when first taken up. |

A start refers to what its run [was admitted by](#starts-of-runs-of-saved-tasks), and is deleted with it. The store also
writes to `quasit_workflow_occupancy` and `quasit_failure_episode`, as [polls](#progress-of-polls) do. Each function that
writes takes the session of one `decide`.

1. `decideSlot` locks the workspace, then the workflow, and stores in one transaction the run, who occupies the
   workflow, the failure of the target that begins or ends, and the slot. A slot is `busy` if the workflow was
   occupied when it was due or is now. Where overlap is allowed, a run that has begun does not count. It answers
   `pending`, and writes nothing, while a gate is closed, and `refused`, and writes nothing, if the slot is not for
   this timer to decide: it is more than 30 seconds old, say, or not above every slot that was decided or given up.
   Asked again, it answers what was decided: for a slot that was admitted as long as its run is kept, and for one that
   was busy or refused until its timer decides a later one. After that, it refuses the slot, for whichever reason then
   applies, and no run comes of it either way.
2. `decideFirstEntry` compares the slot of a run with the time of its first claim, and tells it to `run`, or to `skip` if
   the two are too far apart. Asked again, it answers the same. It rejects a run that is recorded for another workflow or
   slot than its argument names. Its caller has locked the workflow, and enters the run there in the same transaction.
3. `discardSlots` raises `discarded_through`, but never as far as a slot that could still be decided. Only then may
   decisions up to there be deleted. Nothing deletes any yet.
4. `previewSlots` names the next slots and what holds any of them back after the clock of the database went back.
   Those up to the last slot that was decided stay so until the clock is past it, and neither a new activation nor
   `discardSlots` lets them go. It goes by the bounds that `readTimers` answers for many workflows at once.
   `lastDecisions` tells the latest decision of each, and `scheduleSkips` the reasons of skipped runs.

### Schedules of saved workflows

`openSchedules` in `src/saved/schedules/` starts the runs that the schedules of the live settings name. Only the
[opening of a server of saved tasks](#opening-of-a-server-of-saved-tasks) opens it. It has one loop and no timer for
a workflow, so a change of the settings has none to find. Each look reads what is live, and takes the workflows that
are switched on and whose time has come, by the clock of the database. The next look comes at the nearest time that
any schedule names, when `look` says that what is live has changed, once a slot is settled, and after ten seconds at
the latest. So a clock that was set or a change that nobody told of is noticed within ten seconds. A look, the first
one too, takes a time of the last 30 seconds. One that no look reaches by then, as while the process slept or when
the clock was set forward, is gone without a line in the log.

The run of a slot is prepared outside a transaction, and the slot is decided in one. If nothing could be decided, it is
asked for again every second until it is more than 30 seconds old: while a connection is being installed, when something
else has become live, when the database failed, and after a commit that nobody knows the end of. The run is prepared
again each time, unless all that the slot waits for is an installation. A connection that cannot be built is not waited
for, and its slot is refused. Slots do not wait for each other, but at most four are prepared and decided at once. One
that waits for an installation is not among them.

The log has one line for each slot that a look takes, with the ID of its workflow in `workflow` and the time in `at`:

| `msg`          | What it says                                                                       |
| -------------- | ---------------------------------------------------------------------------------- |
| `run started`  | The run of `runId` was queued.                                                     |
| `run refused`  | The run may not be started as things are, by the code in `error`.                  |
| `tick skipped` | The workflow was occupied (`busy`), or the slot became too old undecided (`late`). |

A slot that is no longer for its timer to decide has no line, as after a change of its schedule, nor has one that still
waits when the schedules are closed. `schedules not read` says once that what is live cannot be read, which is tried
again every second, and `schedule not read` that one workflow has a schedule that this server does not understand.

Open it after the installation of what is live, the host of the runs and the first
[check of the live code](#checks-of-live-code-after-a-release), and close it before the installation. `close` decides
nothing more and waits for what is being prepared or decided.

## Notices of failures

`src/runs/notices/` decides once, for each failure, whether a run of the failure task tells of it. Only a
[server of saved tasks](#serve-saved-tasks) opens it, and not the [failure notification](#failure-notification) of a workspace. `quasit_failure_event` keeps
each failure with its time, its code, its IDs and the names that the notice says, as they were then. It keeps no message
of an error, input, cursor or credential. `quasit_notice` keeps what was decided, and a failure without a row there is
pending.

- `pendingFailures` lists what is pending in pages. Go on after the last of each page, whatever became of it, and start
  again from the first after the last page, since a failure can be stored late.
- `decideNotice` prepares the run, then queues it and stores the decision in one transaction. If other settings become
  live meanwhile it prepares again, three times in all. A failure task that is broken or does not take the notice leaves
  the failure pending, and the answer names what to repair.
- `dismissNotice` lets an operator decide that nobody is told, in one transaction with the receipt of the request. If the
  failure is decided already, that decision is the result.

`keepTelling` has all of this done for the runs of saved tasks, whenever the process dies:

1. Each run that has ended is looked at once. Its failure, if it has one, is stored in the transaction that sets
   `ended_seen_at` of its admission, so nothing depends on anybody having heard that it ended. How it ended is what
   [a list of runs](#lists-and-statistics) says. The code of a run that failed by itself is the one that the library was
   given, and the names are those that it was admitted with. A run that the library gave up has no code and is told of
   as `failed`. A run [is deleted](#deletion) only after that. One whose rows the library does not have any more is
   only marked, since nothing says how it ended.
2. Each failure that is pending is decided. One that is blocked holds up none after it, and is decided again once
   something else is live. Only `notice_mismatch`, `input_refused` and `unrecordable` are of the one notice, which
   nothing else can change. Anything else blocks them all, so the first that is found blocked by it answers for the
   rest, and once a minute it is looked for again. `blockers` answers what one of them waits for.

It looks when it is opened, about once a second, and whenever its `look` is called. `onEnded` of [the host of the
runs](#how-a-run-of-saved-tasks-is-carried-out) is called at the moments at which a workflow may be given back, and
neither waits for the other. Whoever stores the failure of anything but a run calls `ask`, as the polls and the
schedules do by their `onFailure`. Without that it is found within a minute. A second finds nothing to do in two short
reads. The log has one line for each decision, one when a failure begins to wait for a repair, with the codes of what
blocks it, and one for what fails, as `notices_unavailable`, which is tried again. A failure that is dismissed while it
waits gets no line for that. A listing of the library that has no answer after five seconds fails too, but the next one
begins only when it has ended. So give it a client whose reads end, as that of `openSealedReads` does, with a session
for it. After a commit whose outcome is not known it stops, as the lock of the server is lost with it. It needs the
library's tables, so open it after the host, and have `onEnded` find it once it is there. `close` waits for the run or
the failure that is under way and leaves the rest to the next start, so it may come before the close of the host. It has
to come before that of the stores.

A decision is final: `admitted`, `dismissed` or `suppressed`, which is because there is no failure task (`disabled`) or
it is the one that failed (`failure_task`). No failure is stored for a test or for a run that told of a failure, so look
for a failed notification among the runs. `notification` only guards against one whose origin was not known.

Four things differ from the served notifier:

- A source that fails is told of even if its workflow starts the failure task, but not if it is the failure task.
- A run that an operator stopped is not told of.
- Whoever sets a failure task for the first time is not told of the failures that were `disabled` before.
- A workflow or connection that is broken is told of as `internal`, and not by the code of its problem.

## Durable runs

`src/durable/` runs work on [DBOS Transact](https://docs.dbos.dev), a durable execution library that keeps
its journal in Postgres, so that a run outlives the process that started it. The runs
of a [server of saved tasks](#serve-saved-tasks) go through it, and those of a workspace do not.

`openDurableRuns` launches the library on a database, unless it [holds the runs](#held-runs) instead.
It is given one function, the body of every run, which gets the run's ID and its input, a string, and
answers a string. The library creates its tables in the schema `dbos`, and the database too if there
is none. A process has the library open once at a time.

- `start` puts a run on the queue under an ID the caller chose and resolves once it is committed. An
  ID in use answers `existing` and changes nothing. A run has a timeout, which counts from when it is
  first taken off the queue, and flat attributes, which `list` reads and filters by without reading
  an input or a result.
- The library looks at the queue from its launch on, so it may take runs off it before `ready()`,
  but none begins before that: until then those taken wait, holding a place and using up their
  timeout. One the library has cancelled by then does not begin. The library looks for passed
  timeouts about once a second, so a run can still begin, and end, shortly after its own.
- A run that a process left unfinished is taken up again under its ID by the next launch. Steps that
  completed are not executed again. After 100 such recoveries the library gives the run up. Each
  launch that takes a run off the queue counts, one that closes before `ready()` included.
- `cancel` ends a run for good under its ID, whatever its epoch, and answers what the run then is, or
  nothing if there is none. One that has succeeded or failed is left as it is. A step that is
  executing goes on to its end, and the run executes none after it. `cancel` and the lists leave alone
  what another application keeps in the same database; `start` and `result` go by the ID alone.
- `engineEpoch` says what an unfinished run can be replayed by, and does not depend on the commit of
  the tasks. A process executes only runs of its own epoch. `listOtherEpochs` lists the unfinished
  runs of the others, which stay as they are for a process of theirs, except that the library
  cancels a run whose timeout has passed whatever its epoch. The queue's settings are stored once,
  for every epoch, and each launch writes its own: two processes running at once would both follow
  those of the later launch.
- `close` refuses starts, results, lists and cancellations, takes nothing more off the queue and cancels no run. A run
  whose steps this process has begun to save goes on as at any other time. Any other stops at once and stays pending
  for the next launch, also one taken up again. `close` waits until no run can still act and all that they saved is
  stored, but no longer than its grace, and then shuts the library down. The grace counts from the call and is cut to
  the longest timer, about 24.8 days. It bounds neither the library's look at the queue nor its last queries.
- The cutoff comes 2 seconds before the end of the grace, or after half of one shorter than 4 seconds. What still
  goes on is told to stop then, and its run stays pending, unless its timeout passes meanwhile. What was settled
  before the cutoff may still be stored, and nothing that the cutoff causes is recorded.
- Every call of `close` answers with the same promise. A later grace counts only if it ends the wait earlier, so
  `close(0)` cuts off and ends the wait at once. The result is `{ status: "stopped" }`, or
  `{ status: "abandoned", count }` with the number of attempts still going as the wait ended. It rejects if the
  library fails to shut down.
- A body counts as stopped once it returns, throws or calls the `park` of its last argument, which never
  settles and so leaves the run pending. A body does any of these only once nothing that it began can still act.
  Its run counts until its steps are stored and, if the body returned or threw, until the library has
  stored that too or has left the run to the execution that owns it now. When the grace ends before that,
  or the library fails to store the end, the run can stay pending. The next launch
  [ends it](#evaluated-runs) as its root had ended, if that was saved, and as interrupted if only other steps were.
- A body still executing when the grace ends goes on until it ends or the process does. Once the close has
  ended the library refuses its later steps. Until the body has ended too, the same process cannot open
  durable runs again, so its work never goes on beside that of a later launch.

The library's hosted services, enterprise features and telemetry export are off, and none of its
environment variables decides anything. It connects to the database server only: to the database it is
given and, to see whether that exists, to `postgres`. If the login has no access to `postgres`, the
library writes a warning each time and goes on. The library writes nothing below a warning to the
console.

### Evaluated runs

`evaluatingBody` makes a body that evaluates a task with core's
[`evaluateRun`](../core/README.md#evaluating-a-run-against-a-journal) over the
[journal](#durable-journal-records) in the run's own steps. The run's input is its sealed envelope, and
its result a sealed `close` with the root's output. Each time the run is taken up, the body asks a
function that it is given for the envelope and reads the run's saved steps. Only if there are none does it ask for
the run's tasks, how to ask its [sources](#sources-of-tools) and what to evaluate it with, and evaluate it. None of
that may record a step. A run that has saved any is never evaluated again: it ends as its root had ended, or as
interrupted.

`openDurableHost` in `src/durable/host/` opens the durable runs with such a function. It is given the key
ring, the store of task revisions, the connections, the key-value store, the policy, the log and the
database in which the runs [write](#local-writes) and their [requests are checked](#a-check-before-each-request). These only carry out what a run was admitted with. The task, the input, the plan of a test run, the terms and
all seven limits come from the envelope, and the tasks from the stored revisions that it lists, each of
which has to be [the text that was admitted](#admission). The host has one TypeScript driver for all its runs, and one
client that sends their [requests to models](#requests-to-models). It closes both once, when the runs have closed. The
inference driver it is given, and whoever opened that closes it, after the runs have closed. Nothing opens this host
yet.

Saved records are sized by the envelope's `maxBytes`, or by the root's input where that is larger. So an
input over the run's limit is recorded, and the run then ends as `limit`.

- A run that fails ends with its code, once its tasks and tools have stopped.
- A call of a tool whose result says `timeout`, `limit` or `cancelled` may have been sent or not, also in a run that
  succeeded. Core [is not told](../core/README.md#evaluating-a-run-against-a-journal). The stored result of a `timeout`
  or `cancelled` [says whether the request was handed over](#durable-journal-records).
- A run that is taken up and whose root had ended has that end, whatever else its steps say of a time that was over
  or of a cancellation, and also if its own time is over by now. A root that succeeded gives the run its output, with
  the time at which it ended, sealed as any result. One that failed or was cancelled gives it the code alone. No
  stored task is read for it and no source asked, so it needs neither. That end counts only if no step before it is
  missing, every task in it has ended, the root was entered if it succeeded, and the names of the root's own steps
  are those of the task, the revision and the exact input that the run was admitted with, and of that outcome.
- A run that is taken up and has saved a step, but not the end of its root, ends as `run_interrupted`: what it
  saved does not say how it could safely go on. So does one that [lost the answer](#one-request-for-each-call-to-a-connection)
  to a call, at once and in the same way. No stored task is read, no source asked, no task begun and no
  call made, whether the run's time is over or not. The first of these reasons that applies is stored with it,
  each with the first saved step that shows it and how many do:

  | Reason            | A saved step shows it                                                                  |
  | ----------------- | -------------------------------------------------------------------------------------- |
  | `unanswered_call` | The open of a call of a tool, or a request to a model, that has no saved result        |
  | `time_refusal`    | The open of a call that was refused because its caller's time was over                 |
  | `timeout`         | The result of a call, or the end of a task, that failed with `timeout`                 |
  | `cancellation`    | The result of a call, or the end of a task, that was cancelled                         |
  | `ambiguous_stop`  | The open of a task that has not ended, or the discovery if there is none, counted once |

  Nobody can tell of the first whether the call was made. It holds also for a call that only reads, that a test
  run answers or that never left the server, and also if the end of the root was saved. The steps of calls made side by side are stored at the
  same time, so one can be missing before another, which makes a run no less interrupted. A step without one
  that is always stored before it, such as its caller's entry, is not of one run, as below.

- An interrupted run first gets a mark in `quasit_run_interruption`. A failure of the database that can
  pass, as for the stored tasks below, is waited out, however long it takes: the line of a run that waits
  says `run waiting to be marked as interrupted` with the code `interruption_unavailable`. After any other
  failure the run ends as `internal`, and its line is
  `{"level":"error","msg":"run not evaluated","code":"interruption_mark_failed",...}` with the `runId`,
  and the `reason`, `position` and `count` below. Such a run can have a mark all the same, when only the
  answer was lost. Once a run has its mark, the body logs
  `{"level":"warn","msg":"run interrupted","code":"run_interrupted",...}` with the `runId`, the `reason`, the
  `position` of the first step that shows it, 0 for the discovery, and the `count` of them. A run that is
  cancelled or that another execution took over before it has the mark gets none from this attempt. After a
  close has begun no statement is sent for a run that was taken up again, and after its cutoff none at all, but one
  that was sent before can still save the mark. The run then stays pending
  with it, as does one that closes between the mark and its end. The mark is looked for before the saved steps
  are read, so the next launch ends such a run by it, does not look for a reason again and writes no second
  mark. The line of a run that waits for that says `run waiting to read whether it was interrupted` with the
  same code.
- What a run has saved is checked before any reason is looked for: that each step opens for its number, its name
  and its kind, and that all of them can be the steps of one run. A step that does not open ends the run with
  the code of its [record](#durable-journal-records). So does one that failed because its record was refused.
  Steps that are not of one run, do not begin with the discovery, or have an end of the root that does not count,
  end it as `internal`, with the line
  `{"level":"error","msg":"run not repeatable","code":"replay_mismatch",...}` and the `reason`. Any other saved
  failure of a step, also that its time was over, ends the run as `internal`. None of these runs gets a mark.
- A run that any other error ends, such as a refused record or a failure of the database, is logged as
  `{"level":"error","msg":"run not evaluated",...}` with the `runId`, a `code` and a `reason` from a
  fixed list. The code is the refusal's, `record_outside_run` or `evaluation_failed`. For the last two
  the library stores `internal`.
- A run that cannot be put together, because its envelope, its stored tasks or its terms are refused or
  missing, ends before its task begins. The body logs
  `{"level":"error","msg":"run not evaluated","phase":"preparation",...}` with the `runId` and the `code`
  that the library stores. The other runs go on.
- The run's saved steps are read before anything is recorded, one at a time and the next only once the run is
  still this execution's. If the database does not answer within 30
  seconds (the option `queryTimeoutMs`), or cancels the query, which the library reports alike, the read
  is tried again after pauses of 1, 2 and 4 seconds, and then of 30 to 90 seconds for as long as it takes.
  When the fourth try has failed, the body logs once
  `{"level":"warn","msg":"run waiting for its saved steps","code":"saved_steps_timeout",...}` with the
  `runId`. No task or tool runs meanwhile, and the run keeps its place in the queue. After a `cancel` or
  its own timeout it ends as cancelled at the next try, and a close leaves it pending. A lost connection
  is the library's to retry, which it does for the kinds it knows. Any other error of the read ends the
  run.
- The run's stored tasks are read after that, and tried again after the same pauses when the query lost
  its connection or found no server at its name or socket, was cancelled, met another transaction, found the server out of a resource such as
  memory, disk or connections, or was ended by an operator. The line of such a run says
  `run waiting for its stored tasks` with the code `stored_tasks_unavailable`. A task that is missing or
  cannot be read as stored is not tried again.
- A run has its limit `timeoutMs`, or that of the root task's manifest or the timeout that it was started with
  where one is less, from when it was first taken off the queue. All that the body waits for before it asks
  the run's [sources](#sources-of-tools) counts, by a clock that a change of the system clock does not move.
  A run whose time is over by then ends as `timeout` without a step. One whose time ends while its sources
  are asked has that `timeout` as its first step, the check of the owner before them included. When that time
  was first counted is read before the saved steps, and tried again as the saved steps are. The line of a
  run that waits for it says `run waiting for its time` with the code `run_time_timeout`.
- Once that time is over, a root that still goes on is stopped and ends as `timeout`, whatever it catches or
  returns after that, and so does the run. A busy process notices late. A root that had answered or failed in
  time keeps that, however long its calls and its driver then take to end. What the stop makes of its
  calls is recorded, and so is the root's close, and only that close as it is recorded says what the run came
  to. So a run that meets a failure of the database or is found to be another
  execution's says so after its time as well. An attempt that was stopped for another reason ends for that
  one. The run itself ends only once its tasks and tools have stopped, also when its root was closed long
  before.
- A run whose root was closed but had not stopped yet at the cutoff of a [close](#durable-runs) is left pending as any
  other that is cut off. The next launch ends it as its root had ended.
- A task records when it has its turn, and until when it may run, also if it is stopped before its
  driver is opened. It records neither if it was refused, if its input breaks its contract, if a test
  run answered it, if it was cancelled before its turn, or if it could not start, because its limit is
  zero or its caller had stopped by then, at its time or at another limit. Nor does the root if its run
  failed or ran out of time before its tools were bound. The end that the root records is the run's end
  above, as the attempt that recorded it had it, or the time of its record plus its own limit if that is
  earlier, as it is when the attempt's clock reads earlier than the one the run was taken off the queue
  by. A called task is stopped at its recorded end, which counts the storing of that record, the opening of
  its driver and all that it does. Its caller goes on at once, also while the task's driver ignores the stop or
  is disposed. What the caller then does is recorded only after the task's close, and it calls nothing before
  the task is closed and all of it has stopped.
- Calls to connections that a task makes at once are made side by side, as many as its `maxConcurrency` allows. Tasks
  and the server's own tools, such as `kv/set` and `lease/claim`, have their turns one at a time in the order of
  the calls, and a call to a connection waits for those before it. The results are stored in that order too, as
  core's [evaluation](../core/README.md#evaluating-a-run-against-a-journal) says, so a server that is killed can
  leave several calls without one.
- `Date.now()` in a task is when its call was issued, by the clock of the attempt that issued it.
- After each of these pauses, after each saved step that was read, after a mark and once all is read, the body checks that
  the run was not cancelled and that this execution still owns it. One that does not begins nothing and
  leaves the run to the execution that does. A check that the database fails is made again as the read of the
  stored tasks is, and the line of a run that waits for it says `run waiting for the check of its owner` with
  the code `owner_check_unavailable`. Any other failure of a check ends the run as `internal`.
- A [close](#durable-runs) stops a run at once that waits for one of these reads or checks or asks its sources.
  After that, tasks start, calls are made and what they come to is recorded until the cutoff, under the same rules as
  ever: the run's owner, a request to cancel it, its leases, budget and time. None of these is renewed.
- The cutoff refuses every later record and then aborts the signals of the run's tasks and tools, and no new call
  begins. A call that this cuts off has no result, so the next launch ends the run as interrupted. Until then the run
  stays pending. The close waits for the run's tasks and tools, for a source that is still listing, for a mark or a read
  that is under way and for a record that is being written, such as the result of a call that had ended. It
  does not wait for a record that is held back until others are stored, nor for the answer to a check of
  the [owner](#sources-of-tools) that the run itself no longer waits for.
- A run that is stopped for good begins no tool and no list of a source after the attempt learns of it, and what
  still goes on is told to stop. After a [request to cancel](#requests-to-cancel) the attempt learns of it
  before the run is cancelled. The library's own `cancel` is noticed within about a second while a step is
  executing, and otherwise at the next record or at the next check of its [owner](#sources-of-tools), the last
  of which comes right before a tool begins. A takeover by another process is noticed only at such a record or
  check, as the library tells of none. A tool that ignores the stop goes on, and its run keeps its place in the
  queue, and a close waits for it, until the tool has ended. What the tool then answers is not stored. None of
  this recalls what was sent.
- None of these stops is a timeout of a step, as no step has one: a time that is over is the run's or a task's own, as
  above, and is not extended by a later launch.
- The library's own errors, for a run that was cancelled or that another execution took over, pass
  through the body as they are when the attempt ends with one. Neither is stored as a failure or logged
  by the body.
- A driver has to make each call and each `drained` report in the asynchronous context of the run, which
  the library knows a run by. What matters is the context the call or report itself is made in. One made
  in another ends the run as `internal` when it makes core enter a record there: core records a call in
  the context of whoever makes it, and starts the next waiting call in the context of whoever reports.

### Admission

`admitRun` answers the envelope that a run is to be started with: the task, its input, the plan of a test
run and the workspace it was admitted from. It reads the workspace once and stores the root and every
task that it reaches, each revision once, in the table `quasit_task_revisions` of the server's database.
The envelope lists those revisions, so the run keeps its tasks when the workspace changes or its
repository is gone. With each it has the SHA-256 of the task's JSON text as admission wrote it, not as a
row that was there already has it. For a test run with an overlay it stores the tasks as the overlay made them, and the
envelope holds the overlay's digest rather than its files.

The envelope also holds the run's seven [limits](../core/README.md#run-budgets-and-cancellation): core's
defaults with the ceilings that the caller gives over them, as they were at admission, so that every
launch gives the run the same. A task's manifest still lowers them as the run goes.

It holds the run's terms too, which are what the run may use, as the server had it at admission. The
server's own tools, policy and connections make them, and nothing of the request does:

- **The state** that the server's own tools act on: `server` for what the server stores, or `private`, which
  every test run has and no other. A test run binds `kv/*` and `lease/*` by the same names and contracts,
  and only for a state of its own. An envelope whose state and plan do not agree is refused when it is
  opened, before any task is read.
- **The host's own tools** that the run's tasks bind, each with its whole contract, its driver, its schema
  tier and whether it says that it only reads, so that a saved call can be checked after the tool changed.
- **What the [policy](../core/README.md#tool-grants) answered** for each binding of a task or of one of these
  tools, denials included. An answer belongs to the revision of the calling task and the alias, so two
  aliases of one tool can differ. `recordedPolicy` later answers a binding from its own entry
  alone.
- **The connection behind each other source** that a binding names, as a fingerprint of its name, driver,
  URL as it is written, header and secret's name. Neither the order of the keys nor the secret's value
  counts, and of these the envelope itself holds the name alone. It is null for a source that had no working
  connection, and one that is added later is not taken for it. It is null too for a name beside the server's
  own tools, such as `kv/missing`, which no connection can have. What a source lists is not asked, so
  nothing is decided of its tools before the [run asks it](#sources-of-tools).

A binding to a name that both a task and a tool have has no answer and fails when the run binds it. So does
one to a name that no task, tool or source has, unless the run is a test, which asks no source, and its plan
answers the call. `refuseOtherTerms`
refuses terms that are not exactly those of the run's tasks.

The plan of a test run is copied, checked and brought to one form before the workspace is read, and checked
again when the envelope is opened. It has two members and no other: `live`, the targets that it lets the run
call, and `answers` by target, at most one of each without an `input`. Every target is one exact name of up to
1,024 characters. A pattern such as `kv/*`, which the served engine takes, is refused, so what a run may do can
be read from its envelope. A refusal does not repeat what the plan says.

Whoever starts a test run can consent to real model requests with `modelGrants`, beside the plan and never in
it, so a saved plan cannot ask to pay. Each grant is for one task at one revision, which the run must reach, and
for one provider and model, all by their exact names. Its `maxRequests` and `maxTokens` must not be over the
run's own limits. The grants are sealed with the plan and core is told none of them. `allowanceFor`
(`src/durable/admission/`) finds the grant of exactly the names of a request, and `chargeRequest`
(`src/durable/host/`) charges the request to it in the table `quasit_model_spend` before it is sent, so what a
run has spent outlives its process. The charge is committed under the lock on the run or the poll that asks,
which must still be the one that the host claimed: two requests cannot both take the last one of a grant and
nothing new is charged to a stopped run. A request that was charged before the stop could still be sent, so the
host [checks that](#requests-to-models) right before it sends. The charge comes once the request has its
credentials and its connection, and nothing takes it back. An attempt that is charged already may have been sent,
so it is never charged again. The tokens of a request are told once it has ended, also after the run was stopped.
`maxTokens` is no hard cap: requests under way can pass it together, and only then is the next refused. A
request whose tokens nobody tells counts as one request and no tokens, so `maxTokens` holds nothing back for a
provider that tells none. A run that is no test is charged in the same way, with its own `maxModelRequests` and
`maxTokens` in place of a grant. Core refuses by these first, so the rows never stop such a run. They tell what it may
have spent, also if it was interrupted.

A request that is refused stores nothing. Refused are an overlay without a test plan, an unknown task, a
`maxBytes` over 67,108,864, which is core's default, and, whatever the limits, an input whose text takes
more than that: the run's records could not be sure to hold them. So is an envelope that
[could not be sealed](#durable-journal-records), above all for the size of its test plan. A run is also
refused, whatever a test plan would answer, for any of these that it can reach:

- **A binding that is not exactly one thing**, if the run is a test: a name that both a task and one of the
  server's own tools have, a name that no task has and that is in no namespace or beside the server's own
  tools, such as `kv/gett`, or one of these tools that has no private state. Its plan could answer such a
  name, and so hide that a real run fails on it. A source without a connection is no such case.
- **A tool of the server's own that is not registered** in `src/engine/tools/local.ts`, which says of each
  whether it reads or changes what the server stores. What the tool itself declares does not count. The same
  registration decides when a run is taken up, for the policy of its records and for each call.
- **A task of another driver** than `typescript` and `inference`, since durable runs have only these.
- **An inference task whose model is of Amazon Bedrock.** Its client in Pi sends by itself, so nothing could check or
  charge a request of it.
- **Names too long for a record**: a call whose path, target, driver and revision could together take more
  than 50,000 bytes of JSON text. The path grows with each level that calls can nest under `maxDepth` and
  the tasks' tools. Of a source's tool only the name counts, since its driver is not known yet.

`admittedCatalog` makes a catalog of exactly those tasks from an envelope. Before it parses any, it
compares the SHA-256 of each stored text with the envelope's, so a row that was changed, whether the run
calls that task or not, is an `internal` failure. So is a revision that is no longer stored, since nothing
deletes one yet.

### Sources of tools

`src/durable/discovery/` binds a run's tools from its records, and lets a new call reach only what the run
was granted and bound. The [host](#evaluated-runs) puts these parts together.

- **`discover`** asks each source of the run's terms once, all at the same time, on the run's first attempt.
  A run that is given no way to them asks none and takes no connection: its answer has each source as `unavailable`.
  So it is for a test run of `openDurableHost`.
  The answer is the run's first record. It has for each source, in the order of the terms, the whole
  descriptor of each tool that the run binds and what the policy answered for each binding of one. A source
  is `unavailable` when it fails, lists a tool twice or outside its name, is late, is not the connection
  that the run was admitted with, or is replaced while it lists, also by a new value of its secret. So is one
  for which no binding of the run is granted any more. One whose connection is being replaced is asked once that
  is ready, within the time below. One whose fingerprint in the terms is null is unavailable without being asked. The record does not say which.
  A later attempt does not ask it again. A [check](#a-check-before-each-request) that is refused for anything
  else, such as another owner of the run or a database that fails, is no answer of a source and ends the
  discovery.
- **Its time** is 30 seconds for all sources together from when they are asked, or what is left of the
  [run's time](#evaluated-runs) where that is less. It is looked at before each source is asked and at each
  answer, so a source that keeps the process busy past it is late and the next is not asked. A source that
  goes on after that keeps its connection until it ends, and the run ends only once it has ended too. If the
  run's own time ends before all is asked and checked, the run ends as `timeout` and there is no listing. The two checks of the owner, before the sources are asked and after, are not under these 30
  seconds, only under the run's time. A close stops the lists and records nothing, so the next launch asks
  again.
- **A listing that does not fit a record** ends the run as `record_too_large`, and so does a call whose path
  and names are found too long now that the drivers are known, also when the run's time has ended meanwhile.
- **`recordedTools`** makes the tools, the sources and the policy that the run is bound with out of its
  terms and that record alone, and refuses a record that is not of those terms. A run binds the same however
  the server has changed. A name beside one of the host's own tools that the run binds is no source, so the
  run fails as it does for any tool that is missing. A source that is unavailable fails the run, except in a
  test run none of whose tools of that source is live: core then binds stand-ins, which its plan answers or
  refuses. A stand-in has the contract that a binding expects, or else takes and gives any object.
- **`liveCalls`** decides on each new call, which a saved result, an answer of a test plan or a refusal is
  not. The policy must grant that one binding now, and one that throws grants nothing. The tool must be what
  was recorded: the same description, schemas, driver, schema tier and mark of only reading. A source is
  listed again for each call, over the connection that then executes it, which must be the one of the terms.
  If a new value of its secret replaces that connection before the request of the call was sent, the call is
  [carried out again](#one-request-for-each-call-to-a-connection) on the new one. A call
  that is refused for any of this fails with `Tool unavailable or no longer permitted`, which its task can
  catch.
- **The time** of the run is looked at again for each new call, and so are that of the task which makes it and
  whether either was stopped: just before the connection is taken, just before its source is asked and just
  before the tool begins, though the process was too busy to stop the task. A call that finds a time over
  begins nothing more. If that is the run's, the run [ends as `timeout`](#evaluated-runs). If it is the task's
  alone, the task does, and its caller goes on.
- **A test run** gets `isolatedCalls` in place of `liveCalls`, which refuses every run whose terms are for a
  private state. `isolatedCalls` is not given what the server stores. A call of
  one of the server's own tools acts on the private state of its run, which is empty at first, is shared by all
  tasks of the run and is gone with the evaluation. It does so only if the plan's `live` names the tool, does not
  answer the call, the policy still grants it and the tool is what was recorded. The calls take effect one after
  another, and a call that was stopped before its turn does nothing. Each acts at the time of its turn by the
  run's clock, which can be long after it was issued and never goes back. What has a time to live has expired at
  the very instant at which that ends. As in a real run, every call but `kv/get` and `kv/list` fails with
  `lease_lost` and changes nothing once a lease has expired that the run won and did not release. A tool of a
  source runs only over a `RestrictedReader` of exactly its name, a capability that can do nothing but read, and
  only if the plan's `live` names it, the policy still grants it, and it is what was recorded. That a tool or its
  connection says it only reads makes it none. The server has no such reader, and giving it one is not enough: a test
  run of `openDurableHost` is given no way to its sources, so one whose plan makes a tool of a source live fails as
  `unavailable` before its root begins. Only [a test of saved tasks](#how-a-run-of-saved-tasks-is-carried-out) is given
  a way to call such a tool as a live run does. As there, no such call is made, not even one that only reads, once the
  test has lost a lease.
- **The owner** is checked before a source is contacted, once more when it has listed, before each
  call, and with all else before [each request](#a-check-before-each-request). The host has the library compare the claim that this execution took the run with to the one in the
  database, so it notices a takeover by a process of the same name too. Before a call it also looks for a
  [request to cancel](#requests-to-cancel) the run. When the check finds the run
  cancelled or taken over, the attempt records nothing more, its tasks and tools are stopped, the call has
  no result, and the run is left as it is or to its new owner. A check, the look for a request included, that
  fails for a reason that can pass, such as a lost connection or a database whose name or socket is gone while it is
  restarted, is made again after the same pauses as the
  [read of the stored tasks](#evaluated-runs). The line of a run that waits for that says `run waiting for the
check of its owner`. A check that fails for any other reason ends the run as `internal`, with its line in the
  log, unless the run had failed or was lost before it, and one that fails while the sources are asked is
  recorded as that step's failure.
- **A check ends with the call that it is for**, or with the discovery: when its task returned, was stopped or has no
  time left, when the run's time is over, when the run is cancelled or lost, and when a close stops the discovery or
  cuts off the call. Until then it waits for an answer, and after that it asks nothing more. A close leaves the run
  pending. At the end of the run's
  time the run ends as `timeout`, as one does whose check is
  answered or fails after its time, except that a run found cancelled or taken over is left as it is whenever
  that is told. A late answer changes nothing. If another execution has taken the run over meanwhile, the
  library stores none of this.

### A check before each request

The drivers of durable runs are not those of the served engine. `guardedDrivers` in
`src/durable/discovery/sending/drivers.ts` has each request wait, once its socket is ready and before its first byte,
for a check of its own, and asks once more in the same turn in which the request is sent. `openDurableHost` takes no
other connections than those that `guardedHolder` makes with these drivers.

- **A scope** says what a driver may send while it lists the tools of a source or makes a call. The request finds it
  through the asynchronous context in which the driver was asked, never by its connection or method, so two calls that
  share a session and a method have one each. What was authorized belongs to one request object and is used up with
  it. A request without a scope, for another connection, or whose scope has ended is not sent.
- **The request of the call** is every request of an HTTP connection, and the `tools/call` of an MCP one. It is
  checked and sent in the order [below](#one-request-for-each-call-to-a-connection), at most once for a call.
- **The messages of a session** are `initialize`, `notifications/initialized`, each page of `tools/list` and an answer
  to what the server asks meanwhile, such as a `ping`. Each has the check of a call, without the tool, and needs one
  granted binding to the source, which is the call's own where it is for a call. Calls that share a handshake have it
  checked for the one that began it. None is sent once the connection was replaced, except that a call which was sent
  goes on to answer its server on the connection that it began on. What a driver does for one call or one listing has
  its checks made one after another, so they hold one session of the database at most, however much a server asks.
- **Nothing else** is sent, but for the [notice of a cancellation](../driver-mcp/README.md), which begins nothing and
  has no check.
- **A check that fails for a reason that can pass**, such as a lost connection, is made again after 1, 2 and 4 seconds
  and then every 1.5 to 4.5, and one whose commit took a second or more to be confirmed is made again at once. That goes
  on until the call is stopped or its time is over, or until the sources had their time, after which the source is
  `unavailable`. A server that closes the idle connection meanwhile ends it too: the call or the listing fails, and
  nothing was sent.
- **A check that fails for any other reason** ends the run as `internal`, also while the sources are asked and also if
  the connection was replaced. That the source, the binding or a lease is lost is an answer and no failure.
- **A request that is refused** ends its call or its listing at once, by that error, with all checks that are still under
  way, and nothing more is sent for it. A call that was sent and has no answer yet then counts as one whose
  [answer was lost](#one-request-for-each-call-to-a-connection), unless the run has another owner. The one exception is
  a request to cancel the run: a call that was sent goes on without its answers to the server until that is decided.

### One request for each call to a connection

`sendOnce` in `src/durable/discovery/sending/` stands between a call to a connection and the moment its one
request begins. It is given what carries the call out, which gets the source and two functions, and goes in this order:

1. **It holds the connection** once every dependency of it is ready, and only if it is the one of the run's terms.
   While one is not, a run waits without holding anything. An abort, the cutoff of a close and the end of its time each
   end that wait at once.
2. **What carries the call out** lists the tools and waits for whatever else it needs.
3. **`recheck`** refuses a tool that is not the recorded one. Then one transaction locks, in the order of a
   [local write](#local-writes), the leases of the owner, what grants the binding and the owner's row, and requires
   all of them to hold still. The owner is the one that began the call, never whoever has the run now. A lease counts
   whether the call uses it or not. A tool, a binding or a lease that does not hold refuses the call, which its task can
   catch. What becomes of a check that fails is told [above](#a-check-before-each-request). The transaction is over before
   anything is sent.
4. **`start`** looks at all that can be told without a wait, and begins the request in the same turn: the policy,
   that `recheck` passed less than a second ago and its leases last still by the database's clock, whether the call or its task was stopped,
   somebody asked for the run to be cancelled, a close cut it off or a time is over, and that the connection was not replaced or closed since step 1, not even by a
   change that was rolled back.

- **A connection that was replaced** before the request began does not end the call of a run, neither when `start`
  refuses for that nor when the driver failed by itself meanwhile. The run waits until nothing uses the old connection,
  lets go of it and begins again at step 1, also if the old one no longer listed the tool. A poll fails with a
  `PollSupersededError` then, since it is to be decided anew. If the call is stopped or its time is over during that
  wait, the caller is told at once. What `recheck` refuses does end the call.
- **The end of the run's time** aborts the call's signal. The caller is told at once, and a `recheck` that waits for a
  lock in the database ends. The driver has to heed the signal itself. However late it does, no request begins after
  that.
- **A request that has begun** is never begun again, whatever it ends with.
- **A call is answered** once its driver has [told](../connections/README.md#what-becomes-of-a-request) of a whole answer:
  an HTTP response with any status, or the MCP message with the call's ID, be it a result or an error. An error status
  of an MCP server counts too. What the call then ends with is recorded, and its task can catch it.
- **The answer is lost** if the request was sent and the driver fails without one, such as when the connection breaks or
  a body or a stream is cut. Nobody knows whether the server acted on the call, so no end of it is recorded. Before its
  task can catch anything, the run is stopped: it records nothing more, and none of its tasks can send anything. Once
  all has stopped, the run ends by what it has saved: as [interrupted](#evaluated-runs), since that call is open. It
  need not be taken up again for that. The lost answer of a [model](#requests-to-models) does not end its run. A call that
  its task or the run stopped, or whose time is over, even if no timer has told yet, is no such call, but is recorded as
  [handed over](#durable-journal-records).
- **The connection is held** until nothing of the call uses it any more, which can be long after the result, also if
  the call was refused or its credential changed. That is once the driver is done and each request that it sent for the
  call has let go of its socket, a handshake and an answer to the server too. `released` tells when. A call never holds
  two.
- **What changes in the database between `recheck` and `start`** is not seen, such as a takeover by another process.
  So nothing may be awaited between the two. Nothing can recall the request either if the run is lost after that and
  before the server acts on it.

### Requests to models

An inference task asks models in the steps of its run, by `src/durable/models/`. Each request that the driver makes, a
retry, a summary of the conversation and a repair of an answer included, is one of its own: an `ask` is stored with
[what it asks](#durable-journal-records) before anything is sent, and an `answer` with what became of it. The next
request or call of the run waits for that. It goes in this order:

1. **The bounds.** A request whose text takes more than 16 MiB ends its task with `limit`, and one for which a test run
   has no grant ends it with `unavailable`. Neither has a step. Of any other the `ask` is stored.
2. **The credentials** are read, and refreshed if they have to be. Without any, nothing is sent, charged or taken from
   `maxModelRequests`, and the task fails with `provider`.
3. **The connection** to the provider is made, over HTTP/1.1 and without a proxy.
4. **The charge** is committed in `quasit_model_spend`, as [Admission](#admission) says.
5. **The check** is that of [each request](#a-check-before-each-request), without a source: the owner of the run, a
   request to cancel it and its leases. All that can stop the run or its task is looked at again in the same turn in
   which the request is sent, so one that is stopped between the charge and the first byte is not sent. The leases of a
   test run are in its private state. That is asked right before the charge is committed and right before the first byte,
   so a request of a test that had lost one before the charge is not charged either, while one of a live run is.
6. **The tokens** that the answer says it used are added to the charge, and then the `answer` is stored.

The driver's library can send once for each request that it makes. Should it send again by itself, that is refused. If it
leaves an answer before its end, such as after an error in it, the connection of that answer is ended.

- **A request that could not be sent** since its provider was not reached is recorded as `unsent`, and the driver asks
  again as after an error that can pass. It is charged if its connection was lost during step 4 or 5, which are then
  waited for. What refuses it there comes before the loss of its connection.
- **An answer that is lost does not end the run**, unlike that of [a call](#one-request-for-each-call-to-a-connection).
  A call may have changed something, and the run then cannot know what. A request to a model changed nothing and has
  only cost something. So the loss is recorded as `lost`, it stays charged with its tokens not known, and the driver may
  ask again: in a new request with steps, a charge and a check of its own, no more often than it retries otherwise, and
  for as long as `maxModelRequests` and the grant last. Nothing of what had arrived is kept, logged, given to the task
  or sent again. An answer is lost if its request was sent and its connection then failed, its body broke off before the
  end that it declares, or nothing came for five minutes, be it the start of the answer or more of it, after which the
  connection is ended. A body that ends as declared in the middle of an answer is an error of the provider, and so is
  one that declares no end and is just closed.
- **A process that was killed** before the `answer` was stored leaves a run that ends as [interrupted](#evaluated-runs),
  and nothing is asked again there. A row in `quasit_model_spend` says that the request may have been sent. If there is
  none, it was not.
- **A request that is stopped**, with its task or its run or at the end of their time, is recorded as that and not as
  lost, and marked as [handed over](#durable-journal-records) if it was sent. It has a second to end and tell its tokens.
- **A check or a charge that is refused** does what it does for a call. One that finds another owner, or cannot be
  answered, stops the run, and a request to cancel holds the request back until that is decided. A lost lease or a grant
  that is spent fails the task.

### Local writes

`kv/set`, `kv/delete`, `lease/claim` and `lease/release` change the server's own database. In a durable run each
call of one is recorded as any call is: its open is stored before anything is sent, and the next call of the
run, whichever of its tasks makes that, waits until the result is stored. `src/durable/changes/` makes the
change in one transaction of its own, once. The process can die between the commit and the result. The run
then ends as [interrupted](#evaluated-runs), and the change is not made again.

The transaction, at `READ COMMITTED`, first waits for all that it needs, always in this order:

1. the rows of the leases that the run holds and of those it asks for, together, in the byte order of their keys
2. the entry that it sets or deletes, also if there is none
3. what grants the binding
4. the row of the run in `dbos.workflow_status`, which has to have the claim that this very execution took the
   run with and to be `PENDING`

The run's row comes last, since a lock on it makes a cancellation or a takeover wait. So does a [request to
cancel](#requests-to-cancel) the run, which the transaction looks for once it has that lock. When nothing is
left to wait for, the transaction reads the database's clock, checks that the run still holds each of its
leases, and writes. Right before the commit is sent, the policy, the times of the run and of its task and
whether either was stopped, or asked to be, are looked at once more, with nothing awaited in between. So
whatever ends a run while its change waits comes before the change, and a change that is committed stays whoever
has the run afterwards.

- **A call that is refused** changes nothing, and its task can catch the refusal: arguments out of bounds, a
  binding that is no longer granted, or a lost lease. So does one whose transaction fails before its commit
  was sent, which fails as `tool`.
- **A run that has another owner**, or none, makes no change, records nothing more and is left as it is. One that
  somebody asked to cancel makes none either, and its call ends only with the run. A poll is stopped by its own
  reservation alone, never by a request for a run of the same ID.
- **A commit that is not confirmed** can have been made or not. The run ends as `internal`, and the call has no
  result. Nothing is tried again. A commit that nobody waits for any more has a second to be confirmed.
- **When a close cuts the run off or time runs out** while a change waits, its session is ended and the change is never
  committed. The database can go on waiting on behalf of the ended session until it gets the lock, and
  keeps the rows that the session had locked until then.
- **A change whose commit was sent before the time ran out** can still be committed and confirmed, and its call
  fails as `timeout` all the same. A task that catches a `timeout` cannot tell, and must not take it for "not
  done". A lease that such a claim won stays with the run.
- **A lease** belongs to the run's execution and all its tasks. Each win has an ID, which no task, record or log
  shows. While a lease that the run won and did not release has expired or gone to another, every one of the
  four tools fails with the code `lease_lost` and changes nothing, `lease/release` too, so the run cannot
  write again. A lease is neither renewed nor given back when the run ends, however it ends.
- **Times to live** count by the database's clock, from when the change stopped waiting. `kv/get` and `kv/list`
  still tell what has expired by the server's clock.
- **The leases are not those of other runs**: durable runs keep theirs in `quasit_lease_acquisitions`, and the
  served engine in `quasit_leases`, so neither sees what the other claimed. The key-value entries are the same.

The host is given `changes`: a pool of sessions on the database that has the runs, and a function that locks
what grants a binding and answers whether it does. A change keeps its session while it waits, so the pool is
best one of its own.

Who makes a change is a `ChangeOwner`, which comes from the host and never from a task. A run is one by its ID
and claim. The other kind is the poll of a trigger, by the ID of its decision, the process that won it and all
that was decided. It has to be what its locked reservation says, which has to be running and not stopped.
`reservePoll` makes such an owner, which is the one of all that the source of
[a poll](#how-a-poll-is-carried-out) does.

### Local changes

The host makes the changes of the four tools in the transactions of [Local writes](#local-writes), and
`localChange`, whose connections `library.ts` sets up, is for a body of one's own, which only the tests have.

A step is recorded after it returns, so one whose process dies in between is executed again: a claim of
leases would find its own keys taken. A body therefore changes leases, key-value entries and whatever
else is in the runs' own database with `localChange`. It is given the step's name and a function, which
gets a connection with a transaction open, may build the stores of `src/store/` over it, and
answers a string. The change and its answer are committed together, so the change is made once, and a body
that is executed again gets the first answer. An [evaluated run](#evaluated-runs) that has saved a step is not
evaluated again, so it asks for no answer twice.

Nothing sent through that connection leaves the function's transaction, and a query that comes after the
transaction has ended is refused. A refusal that nothing handles ends the process, as any unhandled
rejection does. So the function awaits every operation it starts, also when another one fails: with
`Promise.all` or `Promise.allSettled`, not with one `await` after another.

- If the change fails, nothing it did is stored. What the function throws is turned into a `SafeFailure`
  with a code before the library sees it, so that is what the library records and what the body gets,
  also when it is executed again. What the library itself fails with, such as a lost connection, a
  run cancelled meanwhile or a commit that Postgres refuses, comes to the body as it is, in place of the
  function's failure if both happen, and the library may record it as it is. A function that catches a
  failed query must throw again, since its transaction can no longer be committed. A body that needs to
  tell outcomes apart puts them in the answer.
- A process makes one change at a time, so each sees the one before it. While a change does not end, the
  other changes wait: each is tried again after 10 seconds, with a growing pause and a warning in the
  log. So does the end of a run that has made one, for up to 10 seconds. Then the run ends with its
  answers left in the table named below.
- The function may be called again after its transaction was rolled back, by a process that died before
  the commit or a lost connection. So it changes the database through that connection and does nothing
  else.
- While the connection is lost or Postgres keeps refusing the transaction, the library tries again, in
  places without a limit, and a cancellation does not always end that.
- A change that is executing when its run is cancelled is rolled back, unless it was about to commit.
- `close` waits for a change under way to end, also beyond its grace. One that ends after the grace is
  rolled back, unless it was about to commit, and is made only if the body is executed again.

An answer describes the past: a body that won a lease and is executed again later still reads that it won,
and nothing checks that the lease is held.

The step's name and the answer are recorded as given, so a body seals what must not be read there. The
answer is kept in the library's record of the step for as long as the run is, and until the run ends also
in the table `transaction_completion`, which a launch creates and held runs do not need. The library may
fail to delete it there, and the answers of a run that was cancelled or given up may stay, also when the
library deletes the run. A new run under that ID would get the old answers for its own, so do not use the
ID of an ended run again.

The library holds up to 10 database sessions, or as many as the option `sessions` says. Local changes
hold one more, which is closed after 10 seconds without use, and so does clearing the mark of a launch
that begins to close or has been up for 5 minutes, for a moment.

### Requests to cancel

`cancel` of the runs asks the library, which cannot tell whether the operator or the run's own end came
first. `src/durable/cancellation/` decides that in the database. The process that executes the runs decides the
requests from before any run begins until a close cuts off what goes on, or until nothing does. The
[API of saved tasks](#api-of-saved-tasks-and-cases) makes them.

- `askToCancel` commits who asked and when, in `quasit_run_cancellation`, for a run of this application
  that has not ended, whatever its epoch. Any process may ask. The first request stays, whoever asks
  later. It answers `recorded` with that request, `ended` if the run had ended before anybody asked, or
  `unknown`. A recorded request stops nothing yet, and says nothing of how the run ends while it is
  pending or `lost`.
- `reconcileCancellation` decides a pending request. It is for the one host that executes the runs. It
  first has the run's gate closed, by a function that the host gives, so that no attempt at the run
  begins another action. Without that function it refuses. Then, in one transaction, it locks the
  workflow that the run [occupies](#what-a-run-occupies-of-its-workflow), if it does, and then the run,
  cancels it by the library's own statements, checks that the run is cancelled and marks the request
  `confirmed`. A run that ended before keeps its end, one that was cancelled by something else too, and
  the request is `lost`. A request for a run that is no longer there stays pending.
- An action that began before the gate was closed can still go on. A confirmed request does not say that
  it has stopped, and what is to abort it may do so only once the decision is committed.
- Both make their transaction once more when the answer to its commit was lost, which finds what the
  first one left. If that fails too they fail with an `UnknownCommitError`: call them again.
- `keepReconciling` decides all pending requests, oldest first, and begins again a second after each
  pass. A request that takes more than 10 seconds or fails is logged once as `cancellation not decided`
  with the `runId`, and is tried after the others by the next pass. It is still pending, unless the
  answer to a commit was lost and the transaction that was made again failed too: it can then be decided
  already, which the next pass finds. Requests that cannot be read are logged once as
  `pending cancellations not read`.
- `refuseRequested` fails for a run that anybody asked to cancel, and also if the database cannot tell.
  It is for right before an action, since the pass may not have come to the run yet.

Each attempt at a run registers before it does anything, and passes the gate of its run right before each action:

- **A closed gate** refuses at once every list, tool and change of the run, and every operation of a test run on its
  [private state](#sources-of-tools), also by an attempt that begins later, and leaves the other runs alone. A called task can still begin, but reaches nothing. The gate stays
  closed until the runs are launched anew. An attempt also reads the request from the database and closes the
  gate itself if it finds one, as it begins and before each action.
- **A run that would be marked** as [interrupted](#evaluated-runs) gets no mark while a request is not decided. The
  statement that writes the mark looks for it, and only misses one that is committed while it waits for the run's row,
  which can then be lost. Otherwise the run waits for the decision and ends by it. A run whose end or
  mark is stored already keeps that, and a request that is decided keeps no run from its mark, such as one that the
  library was made to take up again.
- **A refusal is told to no task**, since a task that failed by it could end the run before the cancellation does.
  The call waits until the request is decided, holding no connection.
- **A request that nobody can decide** holds the run's place in the queue no longer than the run's own time, after
  which the run ends as `timeout`. A run that had saved a step waits until the library cancels it, at the timeout
  that it was started with.
- **The decision stops the run.** Once it is committed, the signals of the run's tasks and tools abort. The attempt
  ends as the library ends a run that was cancelled or that has another end, and stores nothing more.
- **What ignores the stop goes on**, and the run keeps its place in the queue, its connections and the number of calls
  it may make at once until that has ended. A close waits for it as for any run.

Who asked first and when, whether that is what ended the run, and whether nothing of it goes on any more in this
process, which `isUnderWay` of the runs tells, are three facts, and none follows from another. A run that the library cancelled without one, also when its
timeout had passed, counts as stopped for an unknown reason, as nothing says which of the two it was.

### Tokens by the hour

`spentHours` in `src/store/spend/hours.ts` answers what the requests to models used, by task and by the whole UTC hour
in which each was [charged](#requests-to-models), for the [API of saved tasks](#api-of-saved-tasks-and-cases). It is
asked for the hours between two that it is given, eight days at most, and answers those that have a request, oldest
first. The requests of test runs and of polls count as any other.

An hour has the form that `GET /runs/tokens` gives it, with one member more. `tokens` has what is known to be used. How
many requests of a task have a use that nobody knows is in `unknown`, which is left out if there are none. So a task
that is only in `unknown` used something or nothing, and one with `0` in `tokens` used nothing.

### Lists and statistics

`src/durable/history/summary/` lists the durable runs and counts them, for the
[API of saved tasks](#api-of-saved-tasks-and-cases). It reads the runs of this application on every
queue and of every epoch, and leaves out a workflow that names no application. It never reads an input, a
result, a saved step or a stored task.

What a run came to is decided in one place, `classify`, from the status that the library has of it and from
what is recorded beside it by its ID:

| The library's status                      | Recorded beside it          | The run is shown as                        |
| ----------------------------------------- | --------------------------- | ------------------------------------------ |
| `ENQUEUED`, `DELAYED`                     |                             | `queued`                                   |
| `PENDING`                                 |                             | `running`                                  |
| `PENDING`                                 | the mark of an interruption | `stopping`                                 |
| `SUCCESS`                                 |                             | `succeeded`                                |
| `SUCCESS`                                 | why it was skipped          | `skipped`, with that reason                |
| `ERROR`, `MAX_RECOVERY_ATTEMPTS_EXCEEDED` |                             | `failed`                                   |
| `ERROR`, `MAX_RECOVERY_ATTEMPTS_EXCEEDED` | the mark of an interruption | `interrupted`                              |
| `CANCELLED`                               | a `confirmed` request       | `cancelled`                                |
| `CANCELLED`                               | any other request, or none  | `failed`, with the cause `stopped_unknown` |
| any other                                 |                             | `blocked`                                  |

- No status says that what the run was doing has stopped. Nothing stored proves that a deadline ended a run,
  so a run that the library cancelled at its deadline is `stopped_unknown` too.
- Why runs were skipped comes from a source that the caller gives, since nothing skips a run yet.
- If any of this cannot be read, the answer fails as `unavailable`. A run is never classified without it.

`listClassifiedRuns` answers the runs that match a filter, newest first and then by ID. The database leaves out
what cannot match, and the rest is filtered once it is classified. By default it reads up to 10 pages of 100
runs for one answer. If that does not fill it, `missing` says how many runs it is short of its limit, and
`next` where to read on, also when it has found none. `next` is a place and not a run, so the run there may be
deleted. The answer fails if a page ends or starts in a millisecond of which the database has more than 1,000
rows left, since one could be missed. These are the rows that it did not leave out, those that name no
application included, and not the runs that match: a list of `blocked` runs fails over 1,001 successes of one
millisecond.

An answer is no snapshot, and neither are the pages after each other. Each run is shown as it was when it was
read. One that is created, or whose creation is committed, while the list is read may be answered or not, as may one
that [is deleted](#deletion) meanwhile. None is passed over that was there from the start and still matches when its
page is read, and none is answered twice.

`readClassifiedStats` counts in one pass, up to the instant that it is given, the runs created in the window
and in the one before. Each window has its start and not its end. It also counts as active every
unfinished run, however old, and one created at that instant or later too. The exception is a run from before
both windows whose status this release of the library does not know, which is not counted as active unless
it is on the page that crosses into that time. A run counts once, as it was when it was read, and one whose
end the library did not record has no duration. By default it reads up to 1,000 pages of 1,000 runs, and fails
with `limit` if there are more, since a part would pass for a total.

### The saved steps of one run

`runTraceReader` in `src/durable/history/inspect/` answers what one run has saved so far, opened, for a
person to see, as [its tree](#the-tree-of-one-run) does. It is no ground to go on with a run or to end it.

- The caller gives the run's ID, the epoch it was admitted in if that matters, and a function that says whether
  this ID may be seen. It is asked before anything of the run is read. A caller who may not see the run is answered
  `denied`, also when there is no such run. A function that fails or takes longer than 10 seconds makes the
  answer `unavailable`, and keeps no other read from its place.
- The status and the steps are of one moment, since both are read in one view of the database that can write
  nothing. Steps that were issued side by side can be saved in another order, so one can be missing between
  two others while the run is active.
- `incomplete` is empty only if the run has ended and all that it saved is shown. Otherwise it says why not:
  `active` for a run that has not ended, whatever its steps say, `limit` if there is more than is read,
  `contradiction` if the steps do not fit each other or the status, and `missing_end` if the end of the root
  or of a call is not saved. A run that did nothing, or failed before its root began, has a `missing_end`.
- Instead of a trace there can be a `failure`: `busy` if too many reads are under way, `unavailable` if the
  database fails or is late or nobody waits any more, `damaged` if a step does not open, `missing_status` for
  no run, and `wrong_scope` for one of another application, workflow or epoch than the one given.
- By default it reads up to 5,000 steps, 32 MiB as they are stored and 16 MiB once they are open, and shows
  the first ones of a larger run. A value that goes over the stored limit is refused by its length and not
  fetched. One that is under that limit and too large once it is open is fetched, and left out unopened. How
  large it is then is an estimate from above, which counts what every step has around its value too: 84 bytes
  can count as 312.
- Two reads may be under way at once, and a caller waits up to 10 seconds for one. A read that is given up
  opens no further step, and keeps its place until the database has answered or its session has ended.
- It uses the sessions of `openSealedReads`, which should be at least as many as the places of all readers on
  them.

### The tree of one run

`runTreeReader` in `src/durable/history/tree/` answers one run as a tree, for a person to see: its calls and the
turns of its agents in their order, each within the call that made it, and what its models used. The
[API of saved tasks](#api-of-saved-tasks-and-cases) tells it. It reads
[the saved steps](#the-saved-steps-of-one-run) within the limits above, and once more if the run went on before its
status was listed. It answers the run as [the lists](#lists-and-statistics) show it, the tree, and why it is
`incomplete`, or the `failure`.

- **Status.** If the status is still another than that of the steps, the run is shown as it was when they were read. A
  run whose steps say that its root failed is never shown as succeeded, whatever its status says. A skipped run has no calls, used nothing
  and is not `incomplete`.
- **A turn** is one request to a model and its answer, with the messages that are new since the turn before, the calls
  that the answer asks for and what the tools replied to them. Reasoning is left out. An answer that is lost, or a
  request that was not sent, is an empty message of the assistant with `stopReason: "error"`, and the next turn does
  not repeat what was asked. A request that failed shows only what it asked, and one for a summary of the conversation
  is a retry without messages. A message has the time at which its request was issued.
- **Usage** is counted once for each request, retries and summaries included. It is not `complete` if a request is under
  way, was lost, was given up after it was sent, ended in an error or told nothing of its use. What is known of such a
  request still counts. One that was not sent used nothing. If no step says whether a request that failed was sent, such
  as one that failed for a limit, its use is not known either.
- **Names, drivers and the codes of errors** are shown to all who may see the run, since its lists show such things too.
  Inputs, outputs and the text that a tool reported are payloads, and shown only if the caller discloses them. Receipts,
  digests, step names and the messages of errors are in no tree.
- **The conversation** of a run that is no test is shown only if the caller discloses it, the run was admitted with
  `captureConversation` on, and the server has it on now. A setting that is changed later can so hide a conversation but
  not reveal one. `admittedToShowConversation` in `src/saved/read/` tells the second for a run of saved tasks, from the
  settings that it is pinned to, and says no if those are gone or have another digest. If it cannot be told, the answer
  is `unavailable`. Of a [test run](#test-runs), only the caller's disclosure counts. Whoever discloses a conversation
  discloses what is said in it too, such as the run's input, and the inputs and results of the calls that an agent made.
- **What is not shown is kept all the same.** A run goes on by its steps, so these hold its whole conversation, sealed,
  whatever the setting says. `captured: false` in a fact, and `redacted` in the tree, mean that it may not be shown and
  not that it was never stored.
- **`uncertainEffect`** marks a call that may have changed something outside of the run though no result says so: one
  that was handed over and then failed, a change of what the server stores that ended for its time, or for a limit that
  its answer went over, or one that has no result in a run that has ended. Only the call of a tool that could reach outside has it,
  so neither a task, nor the server's own tools that only read or ran on a test's private state, nor a tool that a test
  answered itself.
- `callId` joins a call with what the agent asked for. It is left out if the conversation is, and if fewer calls were
  made than the answer asked for, since no step says which.

### Deletion

`deleteWorkflows` in `src/durable/maintenance/` has the library delete the workflows that it is given, and not
their children, and answers which of them the database then proves `gone`. A release of the
library that changes its schema needs `look.ts` to be brought up to date first, since until then nothing is
proven gone. The deletion waits up to 10 seconds for a [local change](#local-changes) of another run that is under
way, and then fails as `unavailable` for every workflow of the batch. After any failure it has to be repeated.

It deletes a workflow that still runs as well. So the caller gives it only workflows that have ended, of which no
execution is left and whose IDs are never used again. Otherwise a row can be written after it has looked. A
child is never deleted before its parent has ended, since a parent that asks for the outcome of a child that was
deleted can wait for ever, as it does after a restart.

`keepExpiring` in `src/saved/expiry/` deletes each run of saved tasks that ended more than 61 days ago by the clock of
the database, so that the [statistics](#lists-and-statistics) can compare 30 days with the 30 before. The day more is for
the time that they count back from, which is by another clock. A run waits, and holds up no other, while

- it was not yet looked at [for its failure](#notices-of-failures), or nobody decided who is told of that,
- a request to cancel it is pending, or
- it occupied its workflow within the last day, or anything of it goes on in this process. A slot of a schedule that is
  decided late asks whether the workflow was occupied at its time.

A run goes as a whole, at most 100 in one batch and those that ended first before the others:

1. One transaction locks the admissions, looks at all of this again and sets `deletion_planned_at`. Nothing can refer to
   the run from then on: a request to cancel it finds that it has ended, its failure is decided, and only a run that
   has not ended is entered or occupies anything.
2. The library deletes what it has of the runs, but for those whose row another session has locked: it would wait for
   one of them with the whole batch, and keep a session of its own for that.
3. For those that are proven gone one transaction deletes the request to cancel, the mark of an interruption, what the
   run occupied, its failure with the decision, what a schedule was told of it, and its admission.

A run that was left out or is not proven gone stays as it is after the first of these, and is tried again.
What it spent, a receipt and the decision of a slot are kept with its ID. Each of them answers for the run that there
was, and none starts it again. The attempt of a poll that started it and the decision of a failure that it told of
go [after 30 days](#what-is-deleted-again), mostly before the run. A poll that a receipt names stays, and so does the
failure of another run.

It looks when it is opened, first for what an earlier process left, and then once an hour. A failure is told once in the
log, as `expiry_unavailable`, and tried again after a minute. Each batch that deleted something has one line with the
count. Open it once [the library is launched](#held-runs), and not where the runs are held. `close` begins nothing more
and waits for the step that is under way, for about half a minute at most. Close it before the host and the stores.

### Held runs

A launch puts the runs of its epoch that were pending back on the queue, and each run that it then
takes off the queue has spent an attempt. A run that ends the process would do so again at every
restart, until the healthy runs taken with it had no attempt left either. So `openDurableRuns` first
looks at the database, where it creates what tables are missing but recovers and executes nothing, and
holds the runs instead of launching the library if one of these is so. Either way it then puts right [what the
runs occupy](#what-a-run-occupies-of-its-workflow), which fails the launch if it fails. `state` says whether the runs
are `running` or `held` and, if held, the first `reason` that applies and the IDs of the `runs`
concerned.

- `requested`: the option `hold` is set.
- `failed_launches`: the last two launches failed, and the second began no more than 15 minutes after
  the first. A launch has failed unless the runs began to close or it stayed up for 5 minutes, either of
  which also clears the failures before it. A launch that cannot clear its mark at 5 minutes tries
  again 5 minutes after each failure. A process that was killed for another reason counts, as does a
  launch that an error ended or one still in its first 5 minutes in another process. The 15 minutes
  leave room for a launch that fails at the end of its 5 and for the 5 a supervisor may wait to
  restart it. The runs named are those of this epoch pending now: any of them may be the cause, or
  none.
- `no_headroom`: an unfinished run of this epoch has been taken off the queue 100 times or more. The
  library counts each time, the first included, and gives a run up when the count passes 101, the
  first time and 100 recoveries. At 100, this launch could be the last that executes the run, so it is
  the run's 99th recovery that is the last one made without an operator.

While they are held, no run is taken off the queue, recovered or executed, so none loses an attempt
however often the process restarts. `list`, `listOtherEpochs`, `cancel` and `close` work. `close` waits
for the calls it has accepted, up to its grace, which a later `close` can shorten here too: the library
tries a database that is away again for ever, so a call may never end. It then lets go of the database,
which waits, without a limit, for a query under way, even if the database no longer answers it; a close
while running does the same. The answer counts the calls that were cut off, and the process can open
durable runs again once these have ended. A call that a close cuts off rejects unless its query is under
way, held or running, and whether a cancellation took effect is then not known. `start` and `result` are
refused with an error that says why the runs are held, and `ready` does nothing. No [request to
cancel](#requests-to-cancel) is decided until the next launch. The library does not look
for passed timeouts either, but they go on counting: a run whose timeout passed meanwhile is cancelled
after the next launch.

Held runs do not start to run in the same process. To get out, cancel the run that is the cause and
restart without `hold`:

- After failed launches, a cancellation lets the next launch go ahead if the run is cancelled after
  it, not if it had succeeded or failed. If it was not the cause, two more launches fail and the runs
  are held again, which costs each run an attempt every time they take it off the queue. If no run is
  to blame, start once with `hold` and then without: that too lets the next launch go ahead.
  Restarting alone does not, nor does time.
- Without headroom, each run named has to be cancelled. There is no way to give one its last attempt.

This does not notice a run that uses up memory or blocks the process without ending it, nor one that
ends it only after the launch has been up for 5 minutes, which goes on until a run is at 100 attempts.
A crash outside a run's body is noticed like any other, but no cancellation cures it.

Only one process at a time may open the durable runs of a database. Nothing enforces it, and two that
open at once can both launch where one would have held.

The launches are kept in the table `quasit_durable_launches`, beside the library's own and apart from
them: a row is committed before each launch and deleted once the launch begins to close or has stayed
up long enough. A close whose deletion failed tries again at its end. If that fails too, `close` rejects,
though the runs are closed.

## Health check

With `--health-port <n>`, a port from 0 to 65535, the server answers HTTP on that port, and the
`ready` line carries the port it listens on as `healthPort`. Port 0 picks a free one. Without the
flag nothing listens and the line has no `healthPort`.

`GET /healthz` and `HEAD /healthz` answer `200` with the body `ok` and a newline, as `text/plain`,
once start-up has completed. Until then they answer `503` with no body, as the [API](#http-api)
does. Any other path answers `404`, and any other method on `/healthz` answers `405` with
`Allow: GET, HEAD`, during start-up too. Every response the listener writes carries
`Cache-Control: no-store`. The server never reads a request body: a request that declares one,
including one that sends `Expect: 100-continue`, gets its answer without a `100 Continue` and has
its connection closed afterwards. Node answers some requests itself, without that header: a
request it cannot parse gets `400`, or `431` when its headers are too large, an HTTP/1.1 request
without `Host` gets `400`, and an `Expect` other than `100-continue` gets `417`.

The port listens on all interfaces, because a container's health probe arrives from outside the
container's loopback. `/healthz` serves only that constant: nothing about the workspace, its tasks,
its runs or the version is ever in its response. The same port serves [`/metrics`](#metrics). A
`200` from `/healthz` means the server has started and is not shutting
down. It does not mean that a provider, a connection or a trigger source works.

The listener opens after the inference driver and the engine and before the unfinished runs are
[marked](#failure-notification). It answers `200` only once they are marked and the workflows have
started, just before the `ready` line. A port that cannot be bound, for example because it is in
use, fails start-up with `The health port could not be opened (EADDRINUSE)` and leaves no run marked
and nothing open. At shutdown the listener closes first, so probes fail while the server drains, and
open connections are dropped, so an idle keep-alive or half-sent request cannot hold the process.

## Metrics

With `--health-port`, `GET /metrics` and `HEAD /metrics` on the same port answer the metrics in the
Prometheus text format, version 0.0.4, as `text/plain; version=0.0.4; charset=utf-8`, through
[`@prometheus-io/client`](https://github.com/prometheus/client_js). There is no flag and no port of
their own: without `--health-port` nothing serves them. As for `/healthz`, they answer `503` with no
body until start-up has completed, any other method gets `405` with `Allow: GET, HEAD`, every
response carries `Cache-Control: no-store`, and any other path, including `/metrics/` or one with a
query, gets `404`.

| Metric                                     | Type      | Labels                | Counts                                                                     |
| ------------------------------------------ | --------- | --------------------- | -------------------------------------------------------------------------- |
| `quasit_runs_total`                        | counter   | `task`, `outcome`     | Runs the server started that have finished                                 |
| `quasit_run_duration_seconds`              | histogram | `task`                | Seconds from asking for each of those runs to its result                   |
| `quasit_run_refusals_total`                | counter   | `code`                | Starts the engine refused, by error code                                   |
| `quasit_trigger_polls_total`               | counter   | `workflow`, `outcome` | Ticks of workflows on a source task                                        |
| `quasit_inference_sessions_active`         | gauge     |                       | Inference sessions that are opening, active or idle                        |
| `quasit_inference_sessions_waiting`        | gauge     |                       | Inference session requests waiting for a free session                      |
| `quasit_inference_sessions_opened_total`   | counter   |                       | Inference sessions opened                                                  |
| `quasit_inference_prompts_completed_total` | counter   |                       | Inference prompts that succeeded                                           |
| `quasit_inference_prompts_failed_total`    | counter   |                       | Inference prompts that failed, including those cancelled or timed out      |
| `quasit_inference_prompts_cancelled_total` | counter   |                       | Inference prompts cancelled or timed out, which are also counted as failed |
| `quasit_inference_prompt_seconds_total`    | counter   |                       | Seconds spent in inference prompts, summed                                 |

A run counts once its result is known, whoever started it: a workflow, the [API](#http-api) or a
[failure notification](#failure-notification). `outcome` is `succeeded`, `failed` or `cancelled`,
as history records it, so a timeout is `failed`. A poll of a workflow's source runs without a run
record and is not a run, and neither is a task that a run calls. A run that a program embedding the
server starts on its `engine` is not counted. A start the engine refuses is counted in
`quasit_run_refusals_total` by its code, such as `limit`, `timeout` or `unavailable`, and
not in `quasit_runs_total`, even when history records it as a failed run and the answer names it
by `runId`. That counter has no `task` label, and `POST /runs` with a task the workspace does not
have is answered `404` before the engine sees it. When the tasks cannot be read, that check is
skipped and the engine answers, as the [API](#http-api) describes, and its refusal is counted only
by its code. Either way a name a client sends never becomes a label. A
[test run under an overlay](#a-test-run-under-an-overlay) counts under the task `<overlay>`, whatever
its task, because an overlay can name tasks the workspace does not have.
The histogram's buckets are 0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1200, 1800 and 3600
seconds.

Each tick of a workflow on a source task is counted under the [workflow's ID](#workflows) with one
`outcome`: `items` when the poll returned items, whether or not their run was admitted, `empty`
when it returned none, `failed` for a failed poll or trigger store, `cancelled` when shutdown or a
[settings write](#workflows) that changed or removed the workflow cancelled it, and `skipped_polling` or `skipped_running` for a skipped
tick. A
[schedule](#schedules) is not polled, so it has no samples here.

Only [shutdown](#shutdown) refuses a start as `closed` and cancels a run, and by then the listener
that serves `/metrics` has closed, so a scrape never shows a `closed` refusal or a `cancelled` run.
A scrape shows a `cancelled` poll only after a settings write has changed or removed a workflow.

The `quasit_inference_` metrics copy the inference driver's
[`stats()`](../driver-inference/README.md#limits-and-metrics) at each scrape, counted since the
driver opened at start-up. The `prompts` counters count each prompt once. A scrape only reads counters in memory: it
starts no run, no session and no model request, refreshes no credential and sends no database
query.

Label values are only task names from the workspace, workflow IDs from the settings, `<overlay>`, the outcomes above
and Quasit error codes, so their number is bounded by the workspace's tasks and the workflows. The metrics never
hold a payload, an item, a cursor, an item identifier, a run ID, a secret, a connection setting, a
URL or an error message. Task names and workflow IDs are visible to whoever can reach the health
port, which listens on every interface, so firewall or leave unpublished a port whose names should
stay private. Each server counts on a registry of its own, from zero at start-up; no process
metrics are exported.

## HTTP API

With `--api-port <n>`, a port from 0 to 65535, the server answers HTTP on that port of `127.0.0.1`,
and the `ready` line carries the port it listens on as `apiPort`. Port 0 picks a free one. Without
the flag nothing listens and the line has no `apiPort`.

```sh
quasit serve --workspace my-workspace --memory --api-port 8081
curl -sS -H 'Content-Type: application/json' \
  -d '{"task":"echo","input":{"hello":"world"}}' http://127.0.0.1:8081/runs
# {"runId":"3490d2f2-6c7a-4116-8a16-81db37a9ba68"}
curl -sS http://127.0.0.1:8081/runs/3490d2f2-6c7a-4116-8a16-81db37a9ba68
```

The API of a workspace listens on the loopback interface only, and no flag or option widens it. It authenticates
nobody and it starts runs: whoever reaches the port can run any task in the workspace with any input
and read the trace of every run.

A web page in a browser on the same machine can also reach a loopback port, so every request
passes two checks before anything else:

- The `Host` header must name `localhost`, `127.0.0.1` or `[::1]`, with any port or none. Any other
  `Host` gets `403` `forbidden`, and a request without `Host` never reaches the API and gets `400`.
  A page whose own name was made to resolve to `127.0.0.1` sends that name, so DNS rebinding reaches
  nothing.
- A `POST` or `PUT` must have the media type `application/json`; parameters such as `charset` are allowed.
  Anything else, including no `Content-Type`, gets `415` `unsupported_media_type`. `curl -d` sends
  `application/x-www-form-urlencoded` unless told otherwise. A browser sends a cross-origin JSON
  `POST` only after a CORS preflight, and the API answers no preflight and sends no
  `Access-Control-*` header, so the browser never sends the request.

### API document

`GET /openapi.json` answers the API's [OpenAPI 3.1 document](../api/openapi.yaml), behind the same
checks as every route. It is the reference for every route of the API: its parameters,
bodies, answers and refusals, status by status. The prose below says what those operations do. It describes
`GET /openapi.json`, `GET /server`, `GET /commit`, `GET /contracts`, `GET /workflows/state`, `POST /workflows/<id>/run`, `GET /runs`,
`GET /runs/stats`, `GET /runs/tokens`, `GET /runs/<runId>`, `GET /runs/<runId>/source/<task>`,
`POST /runs`, `GET /history`, `GET /files`, `GET /tasks`, `GET /settings`, `PUT /settings`, `GET /secrets`, `PUT /secrets/<name>`, `DELETE /secrets/<name>`, `GET /draft`, `PUT /draft`, `DELETE /draft`, `POST /draft/publish`, `POST /pull`, `POST /check` and `POST /tasks`. A request to one of them is checked against the document before the route reads
it, and one whose parameters or body break it is answered `400` with
`{ "code": "invalid", "message" }`. The message names the part of the request, `path`, `query` or
`body`, the path of the value at fault within it and the rule it breaks, such as
`query/window must be equal to one of the allowed values`, and never the value. The path stops
before the first key the document does not name, such as a secret's name, so
`{ "secrets": { "<name>": 5 } }` is refused as `body/secrets must be string`. A required body left
out is `must have required property 'body'`. A parameter the document declares as an integer, a
number or a boolean is read as one only when it is written plainly, such as `12`, `-3`, `1.5` or
`true`; anything else, such as `1e3`, `0x10`, `Infinity` or a value with a space, is refused as not
of that type. An integer parameter too large to hold exactly is refused the same way. A number
parameter is read as a double, as a number in a JSON body is, so digits beyond its precision are
lost before it is checked. What a schema cannot say, such as a cursor that names no commit of a
history, is still checked by the route after the document.

Every response the API writes carries `Cache-Control: no-store` and, except for the
[web page](#web-page) and its redirects, a JSON body. `HEAD` answers
with the headers `GET` would send and no body. A failure's body is `{ "code": "<code>" }`, with `"runId"` when the
engine gave the failed start a run ID. Only a refusal carries a message, in the server's words or in the words of the
library that checked what was refused, such as the rule a request breaks or what the YAML parser found in a task's
file, and it never carries what a task, a connection or the engine reported.

`POST /runs` takes `{ "task": "<task name>", "input": { ... } }`. `input` is optional and defaults
to `{}`. `test`, which makes the run a [test run](#test-runs), and with `--overlays` `overlay`, which
a test run [runs under](#a-test-run-under-an-overlay), are the only other keys allowed. The
[API document](#api-document) gives the shape of each. Once the engine has admitted the run, the API answers `202`
with `{ "runId": "<run ID>" }` without waiting for the run to finish; the run can be read at once.
The body is read only up to the `limits.maxBytes` of the [server settings](#server-settings) applied
when the request arrives, or else 1,048,576 bytes, the API's
own default and smaller than the engine's default budget. With `--overlays` it is read up to the
26,214,400 bytes `POST /check` allows, or the `limits.maxBytes` if that is larger. It is counted while it is read, so a
chunked body without a `Content-Length` is cut off too. A client that is still sending a larger body may see its connection
reset instead of the `413`.

`GET /runs` lists the run summaries in history newest first by `startedAt`, and among equal start times by `runId`
in reverse code-unit order, so the order is total and the same on every request, at most `limit` of them, 50 unless
given. `task`, `status`, `test`, `workflow` and `origin` narrow the list, all of them together; `workflow` keeps the
runs that the [workflow](#settings) with that ID started, whatever it was named when they started. The
[API document](#api-document) gives the parameters, the answer and the refusals.

`next` is present exactly when at least one more matching run follows the last one in `runs`. Sending it back as
`after`, with the same filters, answers the page after that run. A cursor is opaque: build none and read none, only
send back one the server gave. It names a place in the order, not a run, so it keeps working after the run it was
taken from is gone. Following `next` never answers a run twice and never skips a run that was there when the first
page was read and still matches the filters. A run that starts while a client is paging normally sorts before the cursor and is not seen. One with
the same start time as the cursor's run, or an older one, can appear on a later page.

A parameter given twice or out of its rule is refused by the document's check, and an `after` within its rule that
the server cannot read is `400` `invalid` without a message. Parameters the route does not know are
ignored. Each request reads every run summary in history and filters and pages them in the server, so its cost grows
with history whatever the filters and the page.

`GET /runs/stats` answers figures for the runs that started in the window ending at the request,
read from the same summaries as `GET /runs`. `to` is the server's clock at the request and `from` is
`to` minus the window, which defaults to `24h`; a day is exactly 24 hours. `runs` counts the runs
with `from <= startedAt < to`, and `previousRuns` the runs of the window just before it. `byStatus`
always holds all five statuses, for the runs counted in `runs`. `durationMs` holds the median and the
95th percentile of `endedAt - startedAt` over the counted runs that have ended, each by the
nearest-rank method, the value at rank `ceil(p * n)` of the sorted durations, in whole
milliseconds; it is absent when none of them has ended. `slices` divides the window into equal
slices ending at `to`, oldest first, each with its `from`, the runs that started in it and how many
of those `failed`. The slices roll with the request and are aligned to no clock or calendar, so no
time zone enters. A run that starts exactly on the boundary of two slices is counted in the later
one. `running` counts every run whose status is `running` at the request, whenever it started, and
`oldestStartedAt` is the earliest start among them. `task`, `workflow`, `test` and `origin` narrow
every figure as they narrow `GET /runs`. The [API document](#api-document) gives the parameters,
the answer and the refusals. Like `GET /runs`, each request reads every run summary in history and
counts in the server, so its cost grows with history whatever the window. The path cannot name a
run: the server's run IDs are UUIDs, never `stats`, and the route is matched before
`GET /runs/<runId>`.

`GET /runs/tokens` answers the model tokens the server's runs spent, per task and hour.

The server counts as it records each call's `finished` event: when the event's `usage` has a `totalTokens` that is a
whole number from 1 to 2^53 − 1, that number is added to the count of the call's name, as its `started` event gives
it, in the whole UTC hour that holds the event's `at`. That usage is the call's own and never its children's, so a
nested call counts once, under its own name. A failed or cancelled call counts the tokens it spent, a
[test run](#test-runs) counts like any other, and a run still in flight counts each call as it finishes. A call
without `usage` or without such a `totalTokens`, or whose start this server did not record, counts nothing. The
counts live in the server's [key-value store](#key-value-store), one entry per hour in the namespace `quasit/tokens`,
its key the hour's start and its value an object from task name to tokens, which no task can bind. Each entry expires
40 days after its last count, by the store's own expiry. With `--memory` they are lost when the server stops, and in
the [database](#database) they survive a restart. Counts are written one at a time, so two calls that finish together
both count, and a task name such as `__proto__` counts like any other. Counting never fails or holds up the recording
of a call: a count that cannot be stored is logged as `tokens not counted` at `level: "error"` with its `reason`, a
code, and loses that count and nothing else. Shutdown waits for a count under way.

The answer covers the 192 whole UTC hours that end with the hour holding the request: `to` is the end of that hour
and `from` 192 hours before it, eight days, enough to hold a client's own today and the six days before it in any
time zone, a day of 25 hours among them. The hours are UTC's, so a zone whose offset is not a whole number of hours
cannot split a count at its own midnight. The current hour is included while it runs. `hours` holds only the hours
with a count, oldest first. The route takes no parameter, and any query string is refused, which the document cannot
say, so the route refuses it itself, as `invalid` without a message. The [API document](#api-document) gives the
answer and the refusals. Each request reads at most 192 entries, whatever the length of history. The path cannot
name a run either, and the route is matched before `GET /runs/<runId>`.

`GET /runs/<runId>` answers the run's summary and its trace events, exactly as the
[run history](../core/README.md#run-history) records them, and `incompleteTail` when the run store reports a partial write at the end, which neither
the Postgres nor the in-memory store does. `status` is `running` until the run has finished. Both
endpoints include `endedAt`, in milliseconds since the Unix epoch as `startedAt` is, exactly when the run
recorded its outcome, `succeeded`, `failed` or `cancelled`: it is the time of the trace's `ended` event. A
running run has none, and neither has an `interrupted` one, since nothing saw when it stopped. Both
endpoints include `commit`, the commit the run's tasks were read at, only for a run that recorded
one, and leave the key out otherwise. A run records one when the server
[runs a commit](#run-a-commit), and none when it reads a working tree. Both include `workflow`,
`{ "id", "name" }`, for a run that a workflow started: the workflow's ID and its name when the run
started. Any other run has no `workflow` key. Both include `origin`, what started the run:
`request` for a run started through `POST /runs`, a [test run](#test-runs) included, which also has
`test: true`; `trigger` for a run a workflow's trigger started, which also has `workflow`; and
`failure` for a run of the [failure task](#failure-notification) that the server started to report a
failure. Every run this server starts and records has an `origin`; one that a program embedding it
starts through the engine without giving an origin has none. Neither field is worked out from another:
`origin` is what the server said when it started the run. A `failure` run whose notice names a run,
`run failed`, `run interrupted`, and `run refused` when it has a `runId`, also has `failedRun`, that
run's ID, copied from the notice the server built, so a list can name it without reading the run's
input. When the run it names could not be recorded at all, such as a triggered run refused because
the history store was unavailable, `failedRun` still names it, and `GET /runs/<runId>` answers `404`
for that ID. Any other run has no `failedRun` key. A read only reads history:
it never calls a task, a tool or a model. The [API document](#api-document) gives the answer and
the refusals.

`GET /runs/<runId>/source/<task>` answers the files that define `<task>` at the commit the run recorded: its `task.yaml` first, then its one
implementation file, with exactly the text that commit holds. It is there so that a trace can be
read beside the code that ran, after the deployed commit has moved on. `<task>` is the rest of the
path, slashes included, as in `/runs/<runId>/source/support/route-ticket`, and the task is found
exactly as the [catalog](../catalog/README.md#reading-a-commit) finds it at that commit, a
[mounted task](#mounted-tasks) at the submodule commit that commit records. It need not be a task
the run called: the commit pins the whole workspace, so any task at that commit can be read through
any run that executed it. The route exists only with `--ref`. It loads the whole commit as
start-up does, once for the requests that ask for it: the server keeps the load of the commit asked
for last, which requests for the same commit share, even while it runs. A request for another
commit replaces it, and a load that fails is not kept. Whether the repository still holds the
commit is asked on every request. It answers `404` `not_found` when the run is
not in history, when the run recorded no commit, as a run of a server that read a working tree does,
when the run [ran under an overlay](#a-test-run-under-an-overlay), whose files no commit holds and
which history does not keep, so no source of it can say what ran,
when the repository no longer holds the commit and when no task of that name exists at the commit. A commit that has
been deployed can disappear, for example when the repository's history is rewritten and the old
commits are collected, as by `git gc` once nothing refers to them, or with no rewrite here at all,
when the repository borrows its objects from another store through `objects/info/alternates` and
that store collects the commit. A borrowed store that is gone altogether cannot be read, which is
`500` `internal`. A repository that holds the commit but whose
tasks cannot be read there, as when a submodule's store is gone, answers `500` `internal` unless
that commit's load is the one kept. The [API document](#api-document) gives the answer and the
refusals.

`GET /contracts` answers everything a run started now could call, as the
[API document](#api-document) describes it. `tools` has one entry for each task, each of the
server's own tools and each tool a connection publishes, sorted by name. `name` is what a manifest gives as `target`. `kind` is `task`, `host` for the
[lease](#leases) and [key-value](#key-value-store) tools or `connection`. `driver` is a task's
driver, and for a tool what a trace shows: `host` for the server's own, the connection's driver, such
as `mcp` or `http`, for a connection's. `input` and `output` are the contract's JSON Schemas exactly
as the engine holds them, so an MCP tool's input names the dialect that the MCP driver adds, and
`schemaTier` is `foreign` for a connection tool whose schemas the engine checks as a third party's
and absent otherwise. `readOnly` is `true` for a tool that declared that it only reads, such as
`kv/get`, `kv/list` or an MCP tool with the [read-only hint](../driver-mcp/README.md#discovery), and
absent on every other tool and on every task. It is the tool's own claim and enforces nothing. The tasks come from a fresh snapshot, of the working tree or of the
[deployed commit](#deploying), which `commit` then names, as `GET /runs` names a run's.

Every request asks each connection for its tools live, all at once, and gives each 5 seconds. A
connection that fails, does not answer in time or lists what a run would refuse as a whole, such as
a tool outside its own namespace or two tools of one name, is named in `unreachable`, sorted, and
none of its tools is listed; the others still are, so `unreachable` is empty when every connection
answered. A [broken connection](#connections) is named there too. A tool whose contract the engine cannot compile, which fails only the runs that bind it,
is left out of `tools` and named in `unusable`, sorted, while the connection's other tools are
listed; `unusable` is always present and empty when there is no such tool. A connection's own error
and a schema's compile error are neither answered nor logged, because they can carry a URL, a
credential or the server's text.

No tool list is kept between requests, but the connection is the one runs use: an MCP session a
listing opens is the session later runs and listings reuse, and a handshake that never completes is
waited on by every run and listing that needs the session, each up to its own deadline. The answer
has no size limit of its own: it holds every tool every connection lists. A listing calls no tool,
task or model, starts no run and counts against no run's budget, so it can be asked while runs are
in flight. Tasks that cannot be read are answered as a run's start is answered for them, with the
catalog's code, such as `400` `invalid` for a broken task file, and without a `runId`; then no
connection is asked.

`GET /commit` answers the [deployed commit](#deploying) that a run started now would read, when the server runs a commit,
and `{}` when it reads a working tree. `message` is the commit's subject, as git's `%s` reads it:
its first line, or the lines of its first paragraph joined by spaces. `committedAt` is its
committer date in milliseconds since the Unix epoch, as a run's `startedAt` is, or `0` when git
reads no date, as for a commit dated before 1970. While
the commit's files [do not load](#a-workspace-that-does-not-load) it is the commit start-up read,
from which a pull moves, and which a run started now is refused for. It
reads no task file and asks no connection, so a client can learn cheaply what the server runs, as
the [client](../client/README.md) does before it sends a checkout's changes as an overlay. The
subject and the date are read from the repository on each request, and a repository that cannot
be read is `503` `unavailable`. The read is waited for as `GET /files` waits for its own, at most
the deadline of a check and no longer once the client goes away, and past the deadline the answer
is `504` `timeout`. The [API document](#api-document) gives the answer and the refusals.

`GET /history?task=<name>` answers the commits reachable from the deployed commit that changed a file under the task's directory,
newest first, at most 50, each named and described as `GET /commit` describes the deployed one.
`<name>` is a task's name as `GET /tasks` gives it, and its directory is `tasks/<name>`. Commits are read along first parents, so a merge is
listed when it changed the directory relative to its first parent, and a task that was moved has
only the history of the directory it is in now. `cursor` is present when there are more commits:
given back as `&cursor=<cursor>`, it answers the next page. It is the last listed commit's name,
and any other value than the full object name of a commit reachable from the deployed commit is
refused with `400` `invalid`. The server hands out only cursors on the first-parent chain it
lists, but a cursor it did not hand out, such as a commit of a merged side branch, is accepted too:
the page continues from that commit along its own first parents, which never leaves what is
reachable from the deployed commit. The [API document](#api-document) gives the parameters, the
answer and the refusals. An unknown task and one without a `path`, such as a [mounted task](#mounted-tasks), whose files this
repository does not hold, are `404` `not_found`. The tasks are read afresh for each request, as
`GET /files` reads its files, with the same deadline, so a deployed commit whose files [do not
load](#a-workspace-that-does-not-load) is refused as `GET /files` refuses it, and a repository
that cannot be read is `503` `unavailable`. The route exists only with `--ref`; without it the
path is `404` `not_found`. Nothing is kept between requests.

`GET /server` answers the version of the server package, read once from its `package.json` at
start-up, and nothing else. It reads no task file, no setting and no store, so it
answers the same also while the [workspace does not load](#a-workspace-that-does-not-load).

`GET /settings` and `PUT /settings` read and replace the [settings document](#settings),
`GET /workflows/state` answers [what each workflow last did and when it next runs](#workflow-state),
`POST /workflows/<id>/run` [ticks a workflow once now](#run-a-workflow-once), and `GET /secrets`, `PUT /secrets/<name>` and `DELETE /secrets/<name>` list, set and remove the
[secrets](#secrets) the connections send.

`GET /files` answers the text of every task file of the workspace a run started now would read, the
working tree or the [deployed commit](#deploying), which `commit` then names, as the
[API document](#api-document) describes the answer, the parameter and the refusals. Each file is
keyed by its path from the workspace root, the path an [overlay](#a-test-run-under-an-overlay) names
it with, and the paths are sorted, so these are exactly the files an overlay may replace: each task's `task.yaml` and its
implementation file under `tasks/`, and each of its saved cases, a
[case file](../catalog/README.md#case-files) `cases/<name>.json` in its directory. A case file is
read as text and never checked, so one that is not a valid case is listed as it is, to be seen and
put right; one whose bytes are no text an overlay could hold, such as an empty file, and a symbolic
link are left out. A [mounted task](#mounted-tasks)'s files and cases, a task in a namespace named
`cases`, and any other file, such as a README, a file in `cases/` with another name or
`mounts.yaml`, are not included. `overlays` says whether the server was started with
`--overlays`. The workspace is
read afresh for each request, with the checks every load gets; only this read
reads case files, never a run or a check. The answer has no bound
of its own on the number of files or their bytes, case files included: only the read's deadline
below bounds it. An overlay sent back is held to the catalog's limits, 512 paths and 4 MiB of
text, and a case file counts toward them as any file does. The answer waits for the read at
most the deadline of a check, 60 seconds or the embedding host's `checkLimits`, and no longer once
the client goes away, but the read itself is not stopped: it runs to its end and its result is
dropped. A
workspace the catalog refuses is answered `400` with `{ "code": "invalid", "message": "<the
catalog's message>" }`, as an overlay it refuses is, and past the deadline `504` `timeout`. A
repository that cannot be read, such as one whose git objects are gone, is no fault of the
workspace: it is `503` `unavailable`, and the answer quotes nothing git printed.

`GET /files?commit=<object name>` answers the same files as an earlier commit held them, so a page can compare two commits' files itself. The name must be the
full object name of the deployed commit or of a commit reachable from it; any other name, an
abbreviated one, one the repository does not hold, one that is not an ancestor, or the name of a
tree or a blob, is `404` `not_found`, which does not say which of those it was. The commit is
loaded as a [run's task source](#http-api) loads one and read as `GET /files` reads the deployed
commit, afresh for each request and with the same deadline, so a commit whose files do not load is
answered `400` with the catalog's message. The answer has no `overlays`, since
no request lays an overlay over an old commit. A repository that cannot be read is `503` `unavailable`. A
missing parameter answers as `GET /files` does; an empty or repeated one is refused by the document's
check, and the parameter on a server without `--ref` is `400` `invalid` without a message.

`GET /tasks` answers in `tasks` every task a run started now could start or call, of the working tree
or the [deployed commit](#deploying), which `commit` then names, as `GET /files` names it, sorted by
`name`, and in `unloaded` each directory whose task does not load, as the [API document](#api-document) describes the answer and the refusals. A task reads:

```json
{
  "name": "support/route-ticket",
  "driver": "typescript",
  "description": "Route a ticket",
  "path": "tasks/support/route-ticket",
  "tools": [{ "alias": "classify", "target": "support/classify-message", "pinned": ["tone"] }]
}
```

`name` is the task's directory below `tasks/`, or for a mounted task its mount's namespace and its directory in the mount. It is what a manifest gives as `target` and a workflow as `task`, and `driver` is the task's
driver, as `GET /contracts` gives it. `path` is the task's directory from the workspace root, the
prefix of its files' paths in `GET /files`. It is present exactly when `GET /files` lists the task's
manifest, and every other task has `unlisted` instead, which says why an overlay cannot name its
manifest: `mounted` for a [mounted task](#mounted-tasks), `cases` for a task in a directory named
`cases`, and `long` for a task whose manifest path the [overlay rules](../catalog/README.md#overlays)
cannot address, one over 1,024 UTF-8 bytes or with more than 32 directory names below `tasks/`,
unless it is in a directory named `cases` too, which gives `cases`. A
task has one of the two, never both. `GET /files` checks each file by itself, so it may
still list the implementation of a task without a `path` whose own path is short enough. `tools`
holds the manifest's bindings in the manifest's order, where a binding's
`pinned` names the input properties the binding's `with` fixes, sorted, and is absent when it fixes
none. The
pinned values are never answered, since they can be anything the task's author wrote. No schema is
answered; `GET /contracts` has them. The tasks are read afresh for each request, as `GET /files`
reads its files: the answer waits for the read at most a check's deadline and no longer once the
client goes away, a workspace refused for anything but one directory's own task is answered `400` with
the catalog's message, a repository that cannot be read is `503` `unavailable` without git's, and past the deadline it is
`504` `timeout`. No connection is asked, nothing is called or written and no
run starts.

`unloaded` names every directory under `tasks/` whose
own task does not load, sorted by `path`, and is empty when all load:

```json
{ "path": "tasks/support/reply", "message": "tasks/support/reply/task.yaml: Missing manifest" }
```

`path` is the directory from the workspace root, `tasks/` and the task's name, also of one whose task would be listed with
`unlisted` once it loads, and `message` the catalog's,
the one `GET /files` is refused with when that directory is the first at fault. It names the file as
[a workspace that does not load](#a-workspace-that-does-not-load) names one and can quote the file's
source. While `unloaded` names any, every run is refused but one under an overlay that repairs them, so the tasks beside it are what could run
once those are put right. A mounted task that does not load, a broken `mounts.yaml`, a name [taken](#mounted-tasks) by the server's own tools or a symbolic link is no one
directory's own failure: the whole answer is then `400`, with nothing listed.

`POST /tasks` answers the same for the workspace as an overlay changes it. Its body is `{}`, or
with `--overlays` `{ "overlay": { ... } }`, the overlay in exactly the shape `POST /check` takes; no
other key is allowed, and the body is read up to the ceiling `POST /check` reads, a larger one being
`413` `limit`. Without `--overlays` a body with `overlay` alone is refused with `403` `overlays_off`
before the overlay is read, and an overlay the catalog refuses is answered `400` with the catalog's
message and a body of another shape with the rule it breaks, as `POST /check` answers them. The answer is what `GET /tasks` would answer were the
overlay's files in the workspace: a task the overlay adds is listed with its `path`, one whose files
it deletes is not, each task's `driver`, `description` and `tools` are its manifest's under the
overlay, and `unloaded` names each directory whose task the overlay leaves broken. `{}` answers exactly what `GET /tasks` answers, and `commit` names the deployed commit the
overlay was laid over. A saved case beside a task is accepted and changes nothing in the answer, as
it changes nothing in a check, but a case written in a directory that holds no task under the
overlay, or deleted in one that holds no task without it, is refused `400` with the catalog's
message, which names its path. The tasks are read as `GET /tasks` reads them, with the same
deadline and answers. Nothing else sees the overlay: no connection is asked, nothing is called or
written, no run starts and the next `GET /tasks` reads the workspace as it is.

```sh
curl -sS -H 'Content-Type: application/json' \
  -d '{"overlay":{"tasks/demo/farewell/task.yaml":null,"tasks/demo/farewell/task.ts":null}}' \
  http://127.0.0.1:8081/tasks
```

`POST /check` checks the workspace a run started now would read, the working tree or the deployed
commit, without running anything, and answers what it found. Its body is `{}`, or with `--overlays`
`{ "overlay": { ... } }`, the [catalog's overlay](../catalog/README.md) of changed task files by
their paths from the workspace root, checked in place of those files for that request alone; no
other key is allowed. The overlay may also hold a task's saved cases, which are validated as the
catalog validates a case and take no part in the check, so a check answers as it would without
them; a case written in a directory that holds no task under the overlay, or deleted in one that
holds no task without it, is reported as a diagnostic of its path, as a file the load refuses is. Without `--overlays` a body with `overlay` alone is refused with `403`
`overlays_off` before the overlay is read, while one with another key beside it is `400` `invalid`. An overlay the catalog refuses is
answered `400` with `{ "code": "invalid", "message": "<the catalog's message>" }`, which names the
path at fault, and a body of another shape with the rule of the [API document](#api-document) it
breaks. The body may be as large as an
overlay at the catalog's default limits when every byte of its text is sent as a six-byte JSON
escape: 26,214,400 bytes.

```sh
curl -sS -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:8081/check
```

The answer is `200` with `{ ok, diagnostics, unreachable, unusable, unverified, references, unreferenced, types, commit? }`:

- `diagnostics` holds each problem as `{ file, line?, column?, code, message }`, sorted by file and
  then position. `file` is a path from the workspace root, for a [mounted task](#mounted-tasks) one
  under its mount's `path`, and `line` and `column` count from 1. `ok` is true when it is empty.
- `unreachable` and `unusable` are what `GET /contracts` would answer, from the same live listing
  with the same deadline.
- `unverified` holds each binding whose target lies in an unreachable connection's namespace, as
  `{ file, alias, target }`, except one to a broken connection, which is a diagnostic with the code
  `unavailable`. Nothing about such a binding can be known, so it is no diagnostic, and
  its tool is typed as taking and returning `unknown`.
- `references` holds each place a TypeScript task's `task.ts` names one of its tools, as
  `{ file, alias, line, column }`, `file` the `task.ts` named as in `diagnostics`, sorted by file
  and then position. `unreferenced` holds each binding of such a task that no reference names, as
  `{ file, alias }` with `file` its `task.yaml`, as in `unverified`, sorted by file and then alias.
  Both cover every TypeScript task the check typed, mounted ones included, and an unreferenced
  binding is no diagnostic: it leaves `ok` as it is, even in a task that has diagnostics.
- `types` holds the generated declarations of each TypeScript task under `tasks/`, by the path to
  write them at, `tasks/<task directory>/types.d.ts`. Its first line
  is the marker the [TypeScript driver](../driver-typescript/README.md#generated-types) writes. A
  mounted task's types are not returned, since a checkout does not own its files.
- `commit` names the commit that was checked, only when the server runs one, also when the
  workspace does not load. It is the commit the load read, even when a pull lands during the check.

What is checked, in order:

1. The workspace loads, under the overlay. A workspace the catalog refuses is still answered `200`,
   with one diagnostic for the file the catalog names, at the position its error gives when it
   gives one, with `ok` false and no types. The catalog stops at its first problem, so only that
   one is reported. It refuses some binding faults itself, so they come out this way, without a
   position: an invalid or repeated alias, a mounted task's target outside the mount's grants and a
   task named inside the namespace of a connection or of the server's own tools, which would make a
   target ambiguous. A repository that cannot be read is no fault of the workspace, so it is no
   diagnostic: the check is answered `503` `unavailable`, quoting nothing git printed.
2. Every binding of every task, mounted and inference tasks included, binds as a run would bind it,
   by the engine's own binding steps: the target exists, a recorded `revision` and `expected`
   contract match, the server grants it, there is no cycle and the pins are valid against the
   target's input. A binding that fails is a diagnostic in its task's `task.yaml` at its entry of
   `tools`, or at its `with` when a pin is at fault, with the code a run of that task fails with.
   Every failing binding is reported, not only the first. A tool named in `unusable` fails as its
   connection, `unavailable`, as in a run.
3. Each TypeScript task gets its declarations: `Input` and `Output` from its manifest, and
   `Context`, whose `tools` has one read-only function per binding, typed from the target's
   contract with the pinned properties taken out.
4. Each `task.ts` is type-checked under `strict` against the library the sandbox provides, with no
   DOM and no Node, both as itself and through its default export against
   `(input: Input, context: Context) => Output | Promise<Output>`. A problem is a diagnostic in
   `task.ts` with TypeScript's position, code `TS<number>` and message, and one of the default
   export's shape is placed at the default export. A tool whose schemas cannot be converted is a
   diagnostic `untyped` at its binding and is typed as unknown.
5. Each typed `task.ts` is read, from its types, for the places it names its tools, as the
   [TypeScript driver](../driver-typescript/README.md#generated-types) describes. A use of `tools`
   or of the context that could hide which tool is meant, such as `Object.keys(tools)`,
   `tools[name]` or a default export that is not a function of `task.ts` typed `Context`, is a
   diagnostic `untraceable` in `task.ts` at that use, also in a task with type errors. The places
   that name a tool are the answer's `references`, and the bindings none names `unreferenced`. Like any
   diagnostic it makes `ok` false, so a [publish](#publish-a-draft) of a draft with one is refused.
   A [pull](#pull-a-newer-commit) runs no check, neither the types nor this rule, so it deploys a
   commit that fails them as it deploys any commit that loads.

No task code runs, no task, tool or model is called, no run starts and nothing is written to the
workspace, the repository or the store. Connections are asked for their tools as `GET /contracts`
asks, and the answer and the log quote no connection's text beyond tool names, descriptions and
schemas. Generating the types and type-checking run in a worker thread, so a check never holds up a
run in flight, and one worker runs at a time while the checks behind it wait in line. A check has 60 seconds from
its arrival for all of it, loading, listing and its wait in line included, and its worker's heap for long-lived objects is capped at
512 MiB; past the deadline it answers `504` `timeout` and past the memory cap `413` `limit`. A
client that goes away stops its check, its listing and its worker, and so does shutdown. A check that stops is logged as
`check stopped` at `level: "error"` with its `reason`, `timeout`, `limit` or `cancelled`. An
embedding host can set both bounds as `checkLimits`.

This table sums up the codes across the routes, by status.

| Status | Code                     | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `200`  |                          | A list of runs, the workspace's files or tasks, a pull, a check, the settings, the draft or its write or revert, a file of the [web page](#web-page), or a workflow's tick asked for whose poll returned no items                                                                                                                                                                                                                                                                                                                                                                                      |
| `202`  |                          | A run was started, or a workflow's tick asked for started one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `204`  |                          | A secret was set or deleted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `302`  |                          | `GET /` or `GET /ui`, redirected to the [web page](#web-page) at `/ui/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `400`  | `invalid`                | The body is not a JSON object of the shape above, its `test` is malformed or it has `overlay` without `test`, with `member` naming it, or for `/pull` and `/workflows/<id>/run` neither empty nor `{}`, an overlay the catalog refuses, a settings document or the `secrets` of its write that break a rule, a secret's name or body that breaks a rule, a draft whose body or overlay is refused, a `GET /runs` parameter is ill-formed, a `/files` `commit` given twice or empty or without `--ref`, the engine refuses the run with `invalid`, or the tasks cannot be read for `/files` or `/tasks` |
| `403`  | `forbidden`              | The `Host` header names another host                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `403`  | `publish_off`            | `/draft` or `/draft/publish` with `--ref` and without `--publish`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `403`  | `overlays_off`           | A body carries an overlay without `--overlays`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `403`  | `secrets_off`            | `PUT` or `DELETE /secrets/<name>`, or a `PUT /settings` that carries any `secrets`, on a database without `QUASIT_ENCRYPTION_KEY`, with a `message` naming the variable                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `404`  | `not_found`              | No such path, `/pull` and `/draft` without `--ref` included, for `/files?commit=` a name that is not the full name of the deployed commit or an ancestor of it, no workflow of that ID, or no task of that name in the workspace                                                                                                                                                                                                                                                                                                                                                                       |
| `405`  | `method_not_allowed`     | Another method on `/openapi.json`, `/runs`, `/runs/stats`, `/runs/tokens`, `/runs/<runId>`, `/runs/<runId>/source/<task>`, `/contracts`, `/commit`, `/server`, `/history`, `/files`, `/tasks`, `/check`, `/pull`, `/settings`, `/workflows/state`, `/workflows/<id>/run`, `/secrets`, `/secrets/<name>`, `/draft` or `/draft/publish`; `Allow` lists the methods                                                                                                                                                                                                                                       |
| `409`  | `conflict`               | A `PUT /settings` or a write of the draft or its publish names a version other than the one stored, or a settings write changed or removed a workflow while its tick asked for was in flight                                                                                                                                                                                                                                                                                                                                                                                                           |
| `409`  | `invalid`                | A workflow asked to tick breaks a rule, with the `message` a settings write gives                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `409`  | `running`                | A workflow asked to tick has a tick in flight, or a run it started is active and it allows no overlap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `409`  | `not_fast_forward`       | A [pull](#pull-a-newer-commit)'s candidate does not descend from the deployed commit, unless that commit does not load and is not stored                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `409`  | `workspace_busy`         | A pull, a publish, or a write or revert of the [draft](#drafts), asked for while a pull or a publish holds the [workspace lock](#publish-a-draft)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `409`  | `draft_dirty`            | A push to [`POST /draft/publish`](#publish-a-draft) while the draft holds files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `409`  | `stale`                  | A write of the draft or a push whose `base` is not the deployed commit, or a publish of a draft made on an older commit, with the `paths` of its files that differ in the deployed one                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `409`  | `behind`                 | A publish while the branch is not at the deployed commit, so a pull comes first                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `413`  | `limit`                  | The body is over the byte ceiling, or over 1,024 bytes for `/pull`, the engine refuses to start the run with `limit`, as for an input over a lower `maxBytes` in the task's manifest, a check's worker runs out of memory                                                                                                                                                                                                                                                                                                                                                                              |
| `415`  | `unsupported_media_type` | A `POST` or `PUT` that is not `application/json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `422`  | `rejected`               | A pull's candidate does not load, takes a working connection's name or would break a working failure task or workflow, or a publish's check found problems, with `check`, or a step of the publish failed or was refused, with a `message`                                                                                                                                                                                                                                                                                                                                                             |
| `500`  | `internal`               | The engine refuses the run with any other code, or something unexpected failed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `502`  | `poll_failed`            | The poll of a workflow's tick asked for failed, with the source's code as `error`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `503`  | `unavailable`            | Start-up has not completed, the engine refuses the run as `unavailable`, history cannot be read, the repository cannot be read for `/files`, `/tasks`, `/check`, a publish's check or a test run's overlay, a pull cannot store the deployed commit, the settings, the secrets or the draft cannot be read or stored, or for a workflow's tick asked for read or written                                                                                                                                                                                                                               |
| `503`  | `closed`                 | The engine refuses the run with that code, or a pull or a workflow's tick is asked for once shutdown has begun                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `504`  | `timeout`                | The engine refuses to start the run with `timeout`, or a check, an overlay's load or a read of the files or the tasks passes its deadline                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

A request that does not reach the API, for example one whose `Host` cannot be parsed or an
HTTP/1.0 request without `Host`, gets `400` `invalid`. Node answers some malformed requests itself,
as for the [health check](#health-check), including an HTTP/1.1 request without `Host`, which gets
`400` with no body.

The task name is checked against the workspace before the engine sees it, so an unknown task leaves
nothing in history. The `404` is decided on a snapshot of the tasks taken just before the start,
so a task removed in between is answered as the engine's refusal, `503` `unavailable`, with a
recorded failed run. When the tasks cannot be read, as while a broken task file is in place, the
check is skipped and the engine answers, with a recorded failed run as for a workflow's run.

A run the engine refuses to start is still recorded as failed in history, where it can appear a
moment after the answer, and the body names it as `runId`. There are two exceptions. A closing
engine admits and records nothing, and its `closed` answer names no run. And when the refusal is
that history itself could not be written, the body still carries the `runId` the engine chose, and
no run is stored under it unless the database applied the write that the server saw fail,
which leaves the run `running` until a start-up marks it interrupted. A run whose input the task's schema rejects is admitted: it is
answered `202` and then fails.

A run started through the API is logged like a workflow's run but without `workflow` and `name`: `run started`
with its `runId` and `task`, and `run finished` with the `runId`, the `task` and an `outcome` of
`succeeded` or the failure code, at `level: "error"` for a failure. The input is never logged. When
`onFailure` is set, a failed run is reported as [`run failed`](#failure-notification), unless it is
a run of the failure task itself.

### Test runs

A test run tries a task with its effects off unless the request turns them on. Send `test` beside
`task` and `input`:

```json
{
  "task": "support/triage",
  "input": { "id": "T-1" },
  "test": {
    "live": ["tickets/get", "kv/*"],
    "answers": {
      "tickets/classify": [{ "input": { "message": "..." }, "output": { "category": "order" } }],
      "tickets/route": [{ "output": { "applied": true } }]
    }
  }
}
```

`{}` is a valid `test`: nothing live and no answers. `live` lists targets, the names a manifest
gives as `target`, each exact or `<prefix>/*` as a mount's `grants` are written. `answers` maps a
target, a task, a connection's tool or one of the server's own, to a list of entries: an entry with
`input` is a recorded call, and one without is the fixed answer for any input, at most one per
target. The engine decides every call of the run's tree, nested tasks and an inference task's model
included, on the input the target receives once a binding's `with` properties are merged, as the
[core](../core/README.md#test-runs) describes: a call is `pinned` when a recorded entry has its
input, else `mocked` when the target has a fixed answer, else a task call runs, else a connection or
server tool call is `live` when `live` names it and `refused` otherwise. The root task always runs,
and so do the model requests of an inference task that runs. A test run records the conversation of
every inference task that runs, nested ones included, whatever `captureConversation` says in
the [server settings](#server-settings). An answered inference task never runs and records none.

An answer is checked against the target's contract and counts against the run's limits as the call
would. A refused call is never made: it fails with `tool`, which the calling task can catch as any
failed call, and a model reads, and the trace keeps as `errorText`, `Refused in a test run. Name it
in live or give it an answer: <target>`, capped at 1,024 characters. Nothing becomes callable that a
normal run of the task could not call: grants, mount confinement and every bind rule apply to `live` and to `answers`. An
answer for a target the run never binds is no error. A connection that cannot list its tools still
binds every tool the run binds from it, so a run recorded from a trace replays with every service
away, as the core describes. Such a tool is never live: a call of it is answered or refused, and a
run that never calls it succeeds without an answer for it. It keeps its binding's `with`, and its
binding's `expected` schemas, when it has them, are the contract it is bound with. An inference
task's model is shown its input schema only: the expected input without its pinned properties, or
any object. A run whose `live` names
one of its tools fails with `unavailable`.

A test run's [`lease/*`](#leases) and [`kv/*`](#key-value-store) calls, when `live` names them, act
on a lease store and a key-value store created for that run alone and dropped when it ends, in
memory whatever the server keeps history in. This holds for every test run of the server, whether
`POST /runs` or its `engine` starts it. A lease a test run claims is free to every other run,
a lease another run holds is free to the test run, and nothing a test run writes survives it.

A failed test run sends no [failure notification](#failure-notification), and a workflow never
starts one. Its `run started` and `run finished` log lines carry `test: true`. It is recorded in
history like any run: its summary and its `run` carry `test: true`, and each call's start in its
trace carries `mode`, `pinned`, `mocked`, `live` or `refused`, none for a task call that ran, and
`unlisted: true` for a tool bound without its connection. A run without `test` gains none of these
keys. The response to `POST /runs` is the same for both.

`test` is validated before a run is admitted, and a malformed one is answered `400` with
`{ "code": "invalid", "message", "member": "<pointer>" }`, where `message` is the rule of the
[API document](#api-document) it breaks and `member` is a JSON Pointer to what is wrong,
such as `/test/live/2` or `/test/answers/tickets~1route/0/output`. Three rules the document's
schema cannot state are checked after it, and one that breaks them is answered with `member` and
no `message`: a target's length in bytes, the one answer without `input` a target may have and the
number of answers in all. A target is text of at most
1,024 UTF-8 bytes, well-formed, without control characters or `*`, made of nonempty segments
joined by `/`, and a `live` entry is at most 1,024 bytes with its `/*`; an entry has `output`, a JSON object, an optional `input`, a JSON object, and no other
key. `live` holds at most 1,024 targets, and `answers` at most 10,000 entries in all. The whole body
is held to the route's byte ceiling like any other. A body refused for anything outside `test`
names no `member`, except an `overlay` without `test`, as below. A body with more than one fault
is refused for one of them.

#### A test run under an overlay

With `--overlays`, a test run can carry `overlay` beside `test`: the
[catalog's overlay](../catalog/README.md) of changed task files by their paths from the workspace
root, in exactly the shape `POST /check` takes. The run executes the workspace as the overlay
changes it, and a saved case in the overlay is accepted and ignored, as for a check: the server never
runs a case, which a client replays as a test run of its own: the task named by `task`, which can be one the overlay adds, and every call of its tree
bind and run against the tasks loaded under the overlay, with the checks every load gets, such as a
task name inside a connection's namespace or a mount's grants. Nothing else sees the overlaid
tasks: deployed runs, workflows, `GET /contracts`, `GET /tasks`, `POST /check` without an overlay and every later
run read the workspace as it is. It is a test run in every other respect.

Without `--overlays` a body with `overlay` is refused `403` `overlays_off` before anything else in
it is read. `overlay` without `test` is refused `400` with `{ "code": "invalid", "message",
"member": "/overlay" }`, unless the overlay is not of the shape the API document gives one, which is
refused first and names no member. An overlay the catalog refuses, or a workspace that does not load under it, is
answered as `POST /check` answers an overlay it refuses: `400` with `{ "code": "invalid",
"message": "<the catalog's message>" }`, but a repository git cannot read is `503` `unavailable`,
with nothing of what git said. A task that does not exist under the overlay is `404`
`not_found`. The load under the overlay has a check's deadline, 60 seconds or the embedding host's
`checkLimits`, and is no longer waited for once the client goes away; past the deadline it is answered `504` `timeout`
and no run starts.

History records `overlayDigest`, the SHA-256 digest of the overlay's entries in any order, on the
run's summary and `run`; a run without an overlay has no such key. The overlay's files are not
stored, so `GET /runs/<runId>/source/<task>` answers `404` `not_found` for such a run.

The listener opens together with the health check, after the inference driver and the engine and
before the unfinished runs are marked, so a port that cannot be bound fails start-up with
`The API port could not be opened (EADDRINUSE)` and leaves no run marked and nothing open. Until
start-up has completed, every request gets `503` `unavailable`. At shutdown the listener closes
first, together with the health check and before admission stops, and drops every open connection,
including one whose request is still being answered. A run it already started is drained like any
other admitted run.

### Drafts

A server that [runs a commit](#run-a-commit) and is started with `--publish` keeps one draft, which
always exists. The draft is a `version`, the [deployed commit](#deploying) it was made on, as
`base`, and a set of changed task files and saved cases in the shape of the
[catalog's overlay](../catalog/README.md#overlays): each path from the workspace root to the file's
text, or to `null` for a deletion. A draft with no file is clean, and its `base` is always the
deployed commit, so a pull moves a clean draft's `base` without giving it a new `version`. A write
does not check the draft against the workspace or run it, so a draft may hold files that do not
load, since it is work in progress; only a [publish](#publish-a-draft) checks it and writes it to
the repository. With `--ref` and without `--publish` every route below is refused with `403`
`publish_off` before a body is read; without `--ref` none exists, and each is `404` `not_found`.
The [API document](#api-document) gives the bodies, the answers and the refusals, status by status.

- `GET /draft` answers `200` with `{ "version", "base", "overlay" }`, and `published` once a
  publish has recorded it. A store that has never held the draft answers it clean at version 0.
- `PUT /draft` takes `{ "version", "overlay" }` and an optional `base`, and nothing else, and
  answers `200` with `{ "version", "base" }`. It replaces the draft's whole file set and keeps its
  `base`. A `base` that is the full object name of the deployed commit also sets the draft's `base`
  to it, in the same write; one that names another commit is refused with `409` `stale` and no
  `paths`, and nothing changes, since the writer worked against a commit that is no longer
  deployed. Any other `base` is `400` `invalid`. A write
  that names any version but the stored one is refused with `409` `conflict` and no message, so a
  client never overwrites a write it has not read, within the same store; of two writes made on one
  version exactly one applies.
- `DELETE /draft` reverts every file: it leaves the draft clean on the deployed commit and answers
  `200` with `{ "version", "base" }`. It names no version.

Each write, revert and publish gives the draft a new `version`, so its versions grow but not by
one, and a version is never given twice for as long as the server keeps its store: with `--memory`
a restart forgets the draft and starts the versions again at 0. While a
[pull](#pull-a-newer-commit) or a publish holds the workspace lock, a write and a revert are
refused at once with `409` `workspace_busy` and change nothing, so the draft a publish read cannot
change under it.

`published` is `{ "commit", "version" }`: it records that the draft at `version` was published as
`commit`, by the last publish. For a [push](#publish-a-draft) `version` is that of the clean draft
the push was published over, so no two publishes record one version. The publish records it as it
leaves the draft clean on that commit, and the next publish replaces it; writes and reverts keep
it. It does not say whose request made the commit: two clients that publish the same version, the
same files, cannot tell which of them did, and the commit may carry the other's message. A pusher
never read the version a push records, so one that lost its answer confirms with
[`GET /commit`](#http-api), as `quasit publish` says to.

Known limits:

- `published` proves only the last publish: a client that lost its answer and finds another
  publish recorded since cannot tell from the draft whether its own went through.
- A store that fails after a publish has deployed leaves the draft's files and `base` as they were
  and records no `published`; only the log line `draft not stored` says so.
- A server with `--memory` forgets the versions and `published` when it restarts, so a version
  read before the restart can name another draft after it.
- A store that fails after a publish has moved the branch, at step 11, answers `503` `unavailable`
  and leaves the new commit on the branch, undeployed; a later pull deploys it, and no `published`
  records it.

A writer resolves a draft that a [publish](#publish-a-draft) refused as `stale` by rewriting it
against the deployed commit: for each path the refusal names, it either drops the path from the
overlay or keeps its own text, and writes the result with `base` set to the deployed commit. The
publish then compares nothing and the draft's text wins for every path it keeps. The server merges
nothing and never looks into the files to resolve; a write is one store write under the version
check.

A body is checked against the API document first, so one of another shape is `400` `invalid` with
the document check's message, such as `body must NOT have additional properties`. Then the overlay is validated as the catalog validates one, with
the server's task formats and the default limits, and by nothing else; an empty overlay is
accepted. One the catalog refuses is answered `400` with the catalog's message. No message quotes a file's text. The body is read
up to the ceiling `POST /check` reads, and a larger one is `413` `limit`.

The draft lives in the server's [key-value store](#key-value-store), under the key `draft` of the
namespace `quasit/draft`, and the last version given under the key `last` of
`quasit/draft-versions`. No task can bind either namespace. With `--memory` it is lost when the
server stops and in the [database](#database) it survives a restart. Reads, writes and reverts run
one at a time, and shutdown waits for one under way. A store that cannot be read or written is
answered `503` `unavailable`. Each write is logged as `draft stored` with the `version`, each revert
as `draft reverted` with the `version`, and each write or revert the route itself refuses, as
`invalid` for its body, as `conflict`, as `stale` or as `workspace_busy`, as `draft refused` at
`level: "error"` with its `code` and a `reason`, the message for `invalid`. A body over the ceiling,
which is answered `413` `limit` before the route reads it, as for `PUT /settings`, and a request
refused as `publish_off` are not logged. No entry quotes a file's text.

### Publish a draft

`POST /draft/publish` turns the [draft](#drafts) into a commit on the branch `--ref` names and
deploys that commit, with no restart. The route exists where the draft's other routes do and is
refused as they are: `403` `publish_off` without `--publish`, before a body is read, and `404`
`not_found` without `--ref`. The body is exactly `{ "version", "message" }` and an optional
`base`, or, for a push, `{ "overlay", "message", "base" }`, read up to the ceiling a
[draft write](#drafts) reads, and a larger one is `413` `limit`: `version` is the draft's version
that the publisher read, `message` the commit message, stored as given, and `base` the full object
name of the commit the publish must land on directly, for a publisher that wants no forwarding. A
push publishes the files of its `overlay`, which is validated as a draft write validates one, in
place of the draft's, as [`quasit publish`](../client/README.md#publish-a-checkouts-changes) does
with a checkout's changes, and never stores them as the draft: refused or not, it leaves the
draft's files as they were. The [API document](#api-document) gives the body, the answers and the
refusals, status by status. A body is checked against it first, so one of another shape is `400`
`invalid` with the document check's message, such as `body must NOT have additional properties` or,
for a push without `base`, `body must have property base when property overlay is present`. A pushed
overlay that the catalog refuses is `400` `invalid` with the catalog's message.

A publish whose body is accepted takes the workspace lock, which a [pull](#pull-a-newer-commit)
also takes, and holds it until it has deployed or been refused. While another publish or a pull
holds it, the publish is refused at once with `409` `workspace_busy`, and so are a pull and a
write or revert of the draft; nothing waits for the lock. The lock lives in the server's process,
since the server runs as one process on one host. A publish then also runs in the queue that pulls
and [settings writes](#settings) share, so a settings write asked for while it runs waits for it,
and neither is checked against a state the other is about to change. It takes these steps in
order, and a refusal at any of them leaves the deployed commit, the branch, the draft and what
runs exactly as they were, but for one at step 11, which leaves the branch at the new commit:

1. Once shutdown has begun it is `503` `closed`.
2. A `version` that is not the stored one is `409` `conflict`, so a publisher publishes exactly
   what it read. A push over a draft that holds files is `409` `draft_dirty`, so it never replaces
   changes made on the server; a clean draft is on the deployed commit, so a push compares nothing
   in step 3 but its `base`.
3. A publish whose `base` names another commit than the deployed one is `409` `stale`, with no
   `paths`, before anything is compared, and its log line's `reason` says so, as in
   `The publish named 0123456789ab, not the deployed commit`; one that names the deployed commit
   goes on as one without `base`. Then a draft made on another commit than the deployed one, its
   `base`, is compared with the deployed
   commit by the catalog's [`differing`](../catalog/README.md#git-repositories): of the draft's
   paths, those whose file is not the same in the two trees. When there are none, the publish goes
   on exactly as for a draft made on the deployed commit: the check, the commit and the gate work on
   the deployed commit, so the new commit's parent is the deployed commit and it keeps everything
   the commits since `base` changed. A file changed and changed back in between is the same. The
   stored draft is not rewritten, so after a later refusal it still records its old `base`.
   Otherwise the publish is `409` with `{ "code": "stale", "paths": [...] }`, the differing paths
   sorted, and its log line's `reason` gives the short `base` and the number of files, as in
   `The draft was made on 0123456789ab, and 2 of its files differ in the deployed commit`, but no
   path. A comparison that fails as a git command, as for a `base` the repository no longer holds,
   is `422` `rejected` with `The draft's commit could not be compared with the deployed commit`.
4. The repository is checked again not to be shallow, as a pull checks, and refused `422` `rejected`
   with `The workspace is a shallow clone, …` if it is. The branch must be at the deployed commit; otherwise it is `409` `behind`: commits
   arrived that no pull has deployed, and a pull comes first.
5. A `message` that the catalog would not [write](../catalog/README.md#writing-a-commit), an empty
   one, one with a NUL, or one that is not well-formed Unicode or holds a noncharacter, is `400`
   `invalid` with the rule, as in `Expected text at /message`. So is a draft with no file:
   `The draft changes nothing: it holds no file`.
6. The workspace is checked under the draft's overlay exactly as [`POST /check`](#http-api) checks
   it, its load, every binding and the types, holding the connections as a check does. A check
   that is not `ok` is `422` with `{ "code": "rejected", "check": { "ok", "diagnostics",
"unreachable", "unusable", "unverified", "references", "unreferenced" } }`, the check's diagnostics exactly as `POST /check`
   answers them, without `types`: each names its file and position, and its message can quote the
   source, as there, such as `Cannot find name 'x'.`. The log line quotes none of it. A check that stops, past its deadline or its memory
   limit or because the client went away, is answered and logged as `POST /check` answers it. One
   that cannot read the repository is `503` `unavailable`, which no log line says.
7. The draft is written as one commit whose only parent is the deployed commit, with the catalog's
   [`commit`](../catalog/README.md#writing-a-commit): the parent's tree with each path of the draft,
   a saved case's as any other, set or removed, the [publisher](#server-settings) of the settings as author and committer, the
   message as given, and no signature. A commit the catalog refuses is `422` with
   `{ "code": "rejected", "message" }` and the catalog's sentence: files that change nothing, a path
   that is no regular file in the parent, or a repository whose config defines hooks. A git command
   that fails, as in a repository that cannot be written, is `422` with
   `The commit could not be written`.
8. The new commit passes the pull's own gate: its files are loaded from the commit itself, as
   start-up would, and it must break neither the [failure task](#failure-notification) nor an enabled
   workflow that works now. A refusal is `422` `{ "code": "rejected", "message" }` with the reason,
   as in `Workflow <id>: Unknown task at /settings/workflows/0/task`. The commit is not always what
   the check saw: deleting a task's files under an overlay takes its whole directory, but the
   commit keeps the rest of it, such as a README or a case file the draft does not delete, and such
   a commit does not load. A draft that deletes a task's files with each of its case files
   removes its `cases/` from the commit too. Deleting every
   task of the workspace also passes the check and is refused here, with
   `<commit>:tasks: No such directory: <commit>:tasks`.
9. Once shutdown has begun meanwhile it is `503` `closed`.
10. The branch moves from the deployed commit to the new one only if it is still at the deployed
    commit; one that moved meanwhile is `409` `behind`, and a branch that cannot be moved `503`
    `unavailable`.
11. The new commit is stored as the [deployed commit](#deploying). A store that fails is `503`
    `unavailable`, and the branch is then one commit ahead of the deployed commit, which the log
    line says; a pull deploys it.
12. The server switches as a pull switches: runs that start from then on read the new commit and
    record it, a run in flight finishes on its own commit, and the failure task and the workflows
    are worked out again over the new tasks.
13. The draft is left clean on the new commit, with `published` recording the commit and the
    version published, for a push the version of the clean draft it was published over. A store that fails is logged as `draft not stored` and changes nothing
    else: the draft keeps its files and its old `base`, and no `published` is recorded.

A publish answers `200` with `{ "commit", "previous" }`: the new deployed commit and the one
before. No answer of a publish quotes what git printed or names a path on disk.
Where a git command fails, in step 3, 4, 7 or 8, the `message` is a fixed sentence for the step,
such as `The ref could not be resolved` for a branch deleted behind the server, `The commit could
not be written` or `The candidate could not be loaded`, and the log line's `reason` carries git's
own first line, as for a pull. Every other answer is `{ "code" }`, with a `message` for `invalid`
and for `rejected` in step 3 or 4, by the commit or by the gate, a `check` for `rejected` by the
check, and `paths` for `stale` from the draft's files; a `stale` for a `base` the publish named
carries none.
Shutdown drops the open connections first, so a publish refused as `closed` usually reaches its
client as no answer at all, as a pull does; its log line says `closed`. A request refused before
its body is checked against the API document logs nothing. Any other publish logs `published` or
`publish refused`, except one whose check does not finish: a check that stops logs `check stopped`,
as `POST /check` does, and one that fails otherwise, as when it cannot read the repository, logs
nothing. A publish that is deployed but whose draft could not be stored logs `draft not stored` after
`published`. The line of a publish is `published` with `version`, `from`, `to` and the `tasks` and
`workflows` the server runs now, or `publish refused` at `level: "error"` with `code`,
`from`, `to` when a commit was written, and `reason`, a sentence that may name a file but never quotes a file's text, a secret or a
value of the settings. A refused publish sends no [failure notification](#failure-notification):
its caller has the answer.

A publish works over a deployed commit whose files [do not load](#a-workspace-that-does-not-load)
and repairs it: the check and the gate judge the result, and the problem is cleared as after a pull.
A commit that a refused publish wrote stays in the object store, unreachable, until git collects
it; the server does not collect it. With `--memory` the deployed commit is not remembered, so the
next start deploys what the branch names, which the publish moved.

What publishing asks of a deployment:

- The repository must be writable by the server: `objects/` and the branch, and the temporary
  index that the catalog builds the tree in needs a writable temporary directory. In a
  [container](#run-in-a-container) with a read-only root, that is the tmpfs at `/tmp`.
- A server that publishes owns its repository. The [sidecar recipe](#run-a-commit-from-a-sidecar)
  mounts the repository read-only and moves `HEAD` itself, so a server run that way cannot publish.
- The server never pushes. The commits it writes exist only in its repository until something
  fetches them from there.
- In a repository with a working tree, the working tree and the index are not updated. A
  checked-out branch that a publish moves therefore shows the publish there as uncommitted changes
  that undo it. A bare repository has no such state.

### Web page

The API's port also serves the [web page](../web/README.md) at `/ui/`, where an operator reads runs
and their traces beside the code that ran, starts test runs and, with `--publish`, edits task files in the [draft](#drafts) and
publishes them, checking them as they change if `--overlays` is set too, and lists the [workflows](#workflows) of the settings with what the server cannot run, switching each on or
off. `GET /` and `GET /ui` redirect there with `302`. The page's files pass the same `Host`
check as the API and carry `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and
`Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'`, so the page loads
nothing from anywhere else and runs no inline script. Styles alone may be inline, because the editor
creates its style sheets at run time; the page never builds markup from untrusted text, so no style
can be injected. The page is read from the build of `@quasit/web` that the server package depends
on, found once at start-up; when that build is missing, the server starts as usual and `/ui/` is
`404` `not_found`.

## Workflows

A workflow starts a task on its own. Workflows are kept in the [settings document](#settings), not
in the workspace, and are changed through `PUT /settings` with no commit and no restart. Each names
a `task`, one `trigger`, an optional fixed `input`, whether it is `enabled` and optionally the
`folder` people file it under, which changes nothing it does, and has an `id` that names it in
history, log lines, failure notices and metrics whatever it is called. The server runs
one trigger for each enabled workflow. A trigger on a source task polls that task and starts one
run of the workflow's task for each poll that returns items. The source `schedule` is built in and
starts runs at the times a cron expression names instead; see [Schedules](#schedules). A disabled
workflow has no timer, polls nothing and starts nothing unless [asked to tick once](#run-a-workflow-once); runs it
started before go on to their end.

```json
{
  "id": "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11",
  "name": "tickets-quick",
  "task": "support/sweep-tickets",
  "trigger": { "source": "support/claim-tickets", "every": 60, "with": { "leaseSeconds": 600 } },
  "input": { "mode": "quick" },
  "enabled": true
}
```

`every` is in seconds and `overlap` defaults to `false`. A source task has a fixed shape. Its input
is `{ settings, cursor? }`, where `settings` is the trigger's `with` and `cursor` is what the source
returned last; the first poll has no `cursor` key. Its output is `{ items: [...], cursor? }`. The
run starts the workflow's task with its fixed input and `items`, the whole list from one poll, as
in `{ "mode": "quick", "items": [...] }`, and records the workflow, as `GET /runs` and
`GET /runs/<runId>` [show](#http-api). The engine validates the task's input when each run starts,
and a mismatch fails that run. Two workflows can start one task, each with its own input.

A settings write checks each enabled workflow against the tasks the server runs now, before
anything is stored: the task exists and its input schema declares `properties.items`; the fixed
input holds no `items`, which only the trigger supplies; the task's input schema accepts the fixed
input by the rule a binding's pinned `with` is checked by; the schema requires no property beyond
`items` and those the input fixes; and the trigger fits its source. A task source exists, its
output schema declares `properties.items` with `type: array`, and the trigger has `every`; a
schedule has no `every` and valid [settings](#schedules). A workflow that breaks a rule is refused
`400` `invalid` with the rule and its path, such as
`Unknown source task at /settings/workflows/0/trigger/source`, which quotes no value. Each rule has
a code, which [`problems`](#broken-workflows) and the log name: `unknown_task`,
`input_without_items`, `input_holds_items`, `input_refused`, `input_incomplete`, `unknown_source`,
`source_without_items`, `every_missing`, `every_unexpected` and `schedule_invalid`. A disabled
workflow is checked for its shape only.

The pinned-input rule refuses a fixed input over a schema with any of the top-level keywords `$ref`,
`const`, `enum`, `allOf`, `anyOf`, `oneOf`, `not`, `if`, `then`, `else`, `dependencies`,
`dependentRequired`, `dependentSchemas`, `patternProperties`, `propertyNames`, `minProperties` and
`maxProperties`, so a task whose input schema uses one takes no fixed input. A workflow with no
fixed input is not checked against those keywords, so such a schema can refuse every input it is
given, and each run it refuses fails as `invalid`.

A stored document replaces the running triggers before the `PUT` is answered. A workflow whose task,
input and trigger are unchanged goes on with its timer, its cursor and any poll in flight, under its
new name when it was renamed. Key order and defaults spelled out, such as `overlap: false` or
`with: {}`, are no change. A workflow that is new, changed or enabled starts as at start-up, and
one that is removed or disabled stops. A poll in flight of a workflow that changed or stopped is
cancelled, even one whose source has already returned items: it starts no run, leaves the state as
it was before the tick, putting the previous cursor back if it had already stored the new one, and
logs `poll cancelled`. The runs it started go on, and a workflow that is changed still skips while
a run it started before is active, unless it allows overlap.

State is stored per workflow ID and source. A rename changes no state and stops nothing. A changed
interval, `with` or `overlap` keeps the cursor, and a changed source starts that source without one.
With a [database](#database), state stored under the old source is kept, so changing back resumes
the cursor stored under it.

### Broken workflows

An enabled workflow that fails the check against the tasks the server runs now is broken: it starts
nothing, and it stays `enabled` in the document, which the server never rewrites on its own. A
stored document or a `--settings` file whose workflow names a task the workspace lacks does not stop
start-up; the server starts with the others, so the settings can be repaired through the API. Which
workflows are broken is worked out again at start-up, for every settings write that is checked against the tasks, stored or refused as `invalid`,
and for every [pull](#pull-a-newer-commit), so a workflow starts by itself once
its task or the workflow is fixed.

Each workflow that becomes broken logs one `workflow broken` line at `level: "error"`, with
`workflow`, `name` and the rule's `code`, and is [reported](#failure-notification) once. One that
stays broken across a later write or pull is not reported again. `GET /settings` and a successful
`PUT /settings` list what the server cannot run as `problems`, each
`{ "path": "/settings/workflows/<i>/...", "code", "message" }`, with the first rule it breaks.
Breakage blocks no other change: a `PUT` refuses only an enabled workflow that fails the check and
is new or does other than the stored workflow with its ID. What a workflow does is its task, its
input, its trigger and whether it is switched on, with defaults spelled out or left out alike, so a
broken workflow sent back unchanged, or with only another `name` or `folder`, is stored and stays
broken. A pull is refused only when an enabled workflow that works now would break.

### Polling

The paragraphs from here to [Schedules](#schedules) are about triggers on a source task. A
schedule is not polled and has no cursor. Each workflow on a source task ticks once when it starts,
at start-up or when a stored document starts it, and then every `every` seconds, measured between
tick starts. The first tick at start-up runs just after the server has opened, so a signal received
during start-up stops the server before any poll. Missed ticks are not replayed. A tick is skipped
while the workflow's previous poll, or the start of the run it found items for, is still in
flight. Unless the trigger sets `overlap: true`, a tick is also skipped while a run the workflow
started is still active, and it does not poll, because a poll would claim items that cannot run
yet. A poll or a run holds its workflow until its execution has stopped, not just until its result
is known: after a timeout, `poll failed` or `run finished` is logged at once, but the workflow
keeps skipping while a driver that ignores cancellation is still running. A poll or run that never
stops keeps its workflow skipping until the server restarts.
Otherwise a tick does this:

1. It invokes the source with the stored cursor and without a run record, so polls leave nothing in
   history.
2. It stores the workflow's state as soon as the poll returns: the cursor the poll returned, or the
   previous one if it returned none, and the time of the poll. A poll that fails, or whose output has
   no `items` array (`invalid`), keeps the previous cursor and records its error code.
3. If the poll returned items, it starts one recorded run of the workflow's task with them. An empty
   poll starts nothing.

A trigger store that fails to read or write ends the tick as a failed poll with `internal`, and no
run starts. A store that never answers holds its tick, and with it the shutdown. The
[database](#database)'s store gives up after its statement timeout instead.

The cursor is stored before the run starts. A run that the engine refuses before it starts, for
example because the server is closing, the task was removed or its input is over a byte limit,
gets the previous cursor back, so the next poll is asked for the same items again. A run that was
admitted and then fails, for any reason including a timeout or an input that the task's
schema rejects, keeps the advanced cursor, and the host does not retry its items. Nor does it
redeliver items after a crash. A source must therefore make unfinished items discoverable again by
itself, for example through a lease that expires. A source that relies on its cursor alone can skip
a batch. With `--memory`, workflow state lives in memory, so a restart loses every
cursor and the next poll starts without one. With a database, the next poll continues from the
stored cursor. Task code is read live for every poll and run.

Each event of a workflow is one JSON line with its ID as `workflow` and its name now as `name`:
`poll failed` with the `error` code, `run started` with the `runId`, `run finished` with the
`runId` and an `outcome` of `succeeded` or the failure code, `run refused` with the `runId` and
`error` code when the engine does not admit the run, `tick skipped` with a `reason` of `polling`
or `running`, and `poll cancelled` when shutdown or a settings write that changes or stops the
workflow cancels a poll in flight. Failures are logged at `level: "error"`; a cancelled poll is not
a failure and is logged at `level: "info"`.
No line holds a payload, an item, a cursor or a setting. A failed poll is also recorded in the
workflow's state, and a failed run is kept in history. A [failure task](#failure-notification) can
report both.

### Schedules

```json
{ "source": "schedule", "with": { "cron": "0 * * * *", "timezone": "America/Los_Angeles" } }
```

The source `schedule` always means this builtin source, even when the workspace has a task named
`schedule`. At each time the expression matches, the server starts one run of the workflow's task with
`{ items: [{ scheduledAt }] }`, where `scheduledAt` is that time as an ISO 8601 string in UTC, such
as `"2027-01-01T08:00:00.000Z"`. It is the time the expression names, not the moment the timer
woke. The task's input schema must declare `items`, as for any trigger. A schedule has no `every`,
no cursor and no state.

A schedule does not fire when it starts: the first run is at the first matching time after the
server starts, or after a stored document starts it. Times missed while the process was stalled are
not replayed. The schedule fires once, for the latest of them, and then waits for the next time. A
time that falls while a run the workflow started
is still active is skipped and logged as `tick skipped` with reason `running`, unless `overlap` is
true, and it is not made up later. So is a time that falls while a poll is in flight that the
workflow made on a source before a settings write gave it this schedule: it is skipped with reason
`polling`, whatever `overlap` says, until the source's execution has stopped. The skip is decided when the timer wakes: if the server was
stalled past a time and the run ended meanwhile, the run for the latest due time starts. As for a
polled workflow, a run stays active until its execution has stopped. A refused run is logged as
`run refused` and the schedule fires again at the next time. The workflow logs `run started`,
`run finished`, `run refused` and `tick skipped` with its ID and name, never with its expression or
zone.

`with` takes `cron`, which is required, and `timezone`, and no other key. `timezone` is a zone name
the runtime knows, such as `Europe/Stockholm`, and defaults to `UTC` whatever the zone of the
machine. `cron` is five fields, minute, hour, day of month, month and day of week, or one of the
nicknames `@yearly`, `@annually`, `@monthly`, `@weekly`, `@daily`, `@midnight` and `@hourly`.
A write is refused, at the path of the setting, for `every`, for any other key, for an unknown or
empty zone, for an expression with another number of fields or with a `:`, for one that the cron
library rejects and for one that never matches, such as `0 0 31 2 *`. The fields take numbers,
ranges, lists, steps, `*`, and month and day names. When both the day of month and the day of week
are restricted, a day that matches either one runs, as in Vixie cron, and a `+` before the day of
week, as in `0 9 1 * +MON`, requires both instead. `L` (last), `W` (nearest weekday) and `#` (nth
weekday of the month) are accepted too, as in `0 9 L * *`, `0 9 15W * *` and `0 9 * * MON#1`.

Changes to daylight saving time follow Vixie cron. An expression whose minute and hour fields hold
no `*` and no step, such as `30 2 * * *` or `30 2,14 * * *`, runs a time that the clocks skip at the
first minute after the gap, on the same day: in `America/New_York` on 14 March 2027 both run at
03:00 local time instead of 02:30. When the expression also names that first minute, the two are
one run: `0 2,3 * * *` runs once that night, at 03:00. A time that happens twice when the clocks go
back runs once, at its first occurrence: `30 1 * * *` runs at 01:30 EDT on 7 November 2027 and not
again at 01:30 EST.
An expression with `*` or a step in its minute or hour field, such as `*/20 * * * *`, runs at the
times that exist: none in the skipped hour, and on both passes through the repeated hour. Where a
gap ends at midnight, as in `America/Nuuk` on 30 March 2024, no minute after it is left on that day,
so `30 23 * * *` does not run that day.

### Workflow state

`GET /workflows/state` answers what the server remembers of each workflow between ticks and when it
next ticks it, one entry for each workflow of the settings it runs on, in the document's order, as
the [API document](#api-document) describes it. Times are milliseconds since the Unix epoch, as a run's `startedAt` is. `polledAt` is when the
workflow's last poll finished and `error` the error code it failed with, both from the
[stored state](#polling) of the workflow and its source, so a workflow switched off keeps them.
`polledAt` is absent before the first poll, and `error` when the last poll succeeded. A schedule
keeps no state, so it has neither. `nextAt` is when the scheduler will next tick the workflow, as
its timer holds it: for a workflow on a source task, the moment it starts until its first tick, and
then `every` after its last tick, which after a step of the machine's clock is still the time the
tick will happen at; for a schedule, the next time its expression names after the last
one it fired at, which a step of the machine's clock does not move. A workflow that is switched off
or [broken](#broken-workflows) runs no trigger and has no `nextAt`, nor does any once shutdown has
begun.

The answer reads the settings the server runs on, the trigger store and the scheduler, and nothing
else: it asks no connection and reads no task file and no run. A trigger store that cannot be read
is `503` `unavailable`, and the server stays up. The route is there whenever `GET /settings` is,
answers `GET` and `HEAD`, and starts nothing.

### Run a workflow once

`POST /workflows/<id>/run` ticks the workflow with that ID once now, exactly as its trigger ticks,
and records the run it starts as the workflow's, with `origin: "request"`, so that
`GET /runs?workflow=<id>&origin=request` lists it. It is not a test run. It is how a workflow is
tried before it is switched on: a switched-off workflow ticks too, and still gets no timer. The
route is there whenever `GET /settings` is and answers only `POST`. Its body is nothing or `{}`, as
for [`POST /pull`](#pull-a-newer-commit), read up to 1,024 bytes; any other body is `400` `invalid`.

The workflow is looked up in the settings the server runs on, and an ID that none has is `404`
`not_found`. It is checked by the rules an enabled workflow is checked by, against the tasks the
server runs now, whether it is switched on or off, so a [broken](#broken-workflows) workflow, or a
switched-off one that would be broken, is refused `409` with `{ "code": "invalid", "message" }`, the
message being the rule and its path as a settings write words it, such as
`Unknown task at /settings/workflows/0/task`. The lookup and the check wait in the queue that
settings writes, pulls and publishes share.

On a source task the tick is one [poll](#polling) with the stored cursor and the trigger's `with`,
which stores the cursor, `polledAt` and an `error` as a timer's tick does, followed by one run of
the workflow's task with its fixed input and the items, when the poll returned any. On a schedule it
is one run with `{ items: [{ scheduledAt }] }`, where `scheduledAt` is now, as an ISO 8601 string in
UTC. The answer is sent as soon as what the tick did is known: `202` with `{ "runId" }` once the run
is admitted, without waiting for it to end, and `200` with `{}` for a poll that returned no items.
A poll that fails is `502` with `{ "code": "poll_failed", "error" }`, whatever the source failed
with: `error` is the code the workflow's state stores, such as `timeout`, `unavailable`, `tool` or
`invalid` for an output without an `items` array, so that a client never reads the source's fault
as its own. A run the engine refuses is answered as `POST /runs` answers that. A trigger store that
cannot be read or written is `503` `unavailable`, as for `GET /workflows/state`, the tick is logged
as `poll failed` with `internal` and leaves nothing in flight, and the server stays up.

A tick asked for never runs beside the workflow's own. It is refused `409` `running`, and does
nothing, while a tick of the workflow, its timer's or another request's, is in flight, and, unless
`overlap` is true, while a run the workflow started is active. A schedule's tick is the start of
its run, which already counts as active. Every tick shares that guard, so while a tick asked for is
in flight the timer's tick is skipped as `tick skipped` with reason `polling`, and a run it starts
counts as one the workflow started for every later skip. The timer is not moved: `nextAt` in
`GET /workflows/state` and a schedule's next time stay as they were. A settings write that changes
the workflow's task, input or trigger, or removes the workflow, while its poll is in flight cancels
the tick as it cancels a timer's poll in flight: it starts no run, puts the cursor back and logs
`poll cancelled`, and the request is answered `409` `conflict`, since the workflow it asked for is
no longer the one stored. A rename alone changes nothing and the tick goes on under the new name.
Nor does switching the workflow on or off cancel the tick: a switched-off workflow may be run once,
so the switch is no reason to drop a run that was asked for, and the tick starts its run. A
schedule's tick is only the start of its run, so once it has started nothing cancels it. Shutdown cancels a tick in flight
as it cancels a timer's poll, so it starts no run. It closes the API and drops its open connections
first, so a request made once shutdown has begun is refused its connection rather than answered,
and one in flight when it begins may get no answer at all. The log lines are a tick's own, `poll failed`,
`poll cancelled`, `run started`, `run finished` and `run refused`, with the workflow's ID and name,
and like every line of a workflow they quote no input.

## Leases

Every workspace has two host tools for leases: named claims that expire by themselves, with which a
workflow skips work that another run already has. A manifest requests them like any other tool, as
`lease/claim` and `lease/release`, under an alias of its choice, and the server grants them as it
grants every binding. A trace shows each call with the driver `host` and its full input and output.
Both change what is held, so neither declares [`readOnly`](../core/README.md#tool-grants).

`lease/claim` takes `{ entries: [{ key, value? }, ...], ttlSeconds, limit? }` and returns
`{ claimed: [...] }`. It tries the entries in order and wins each one whose key no unexpired lease
holds, until it has won `limit`, which defaults to the number of entries. Of two entries with the
same key only the first can win. For each entry won, `claimed` holds its `value`, any JSON value,
or its key when it has none, in entry order. A won key is held for `ttlSeconds`; a lost key's lease
is left as it was, so a claim never extends a lease. The claim is atomic, and two calls never both
win a key. `lease/release` takes `{ keys: [...] }`, returns `{}` and removes the leases of those
keys at once; a key nobody holds is no error. Keys are opaque strings that the workflow builds, for
example one per item, or one per group of items that must not be worked on at the same time.

| Field        | Bounds                                                          |
| ------------ | --------------------------------------------------------------- |
| `key`        | A string of 1 to 512 characters, counted as Unicode code points |
| `entries`    | At most 1,000 entries                                           |
| `keys`       | At most 1,000 keys                                              |
| `ttlSeconds` | An integer from 1 to 604,800, one week                          |
| `limit`      | An integer from 0 to 1,000                                      |

A call outside these bounds, or with any other property, fails as `invalid` before it reaches the
store. A key that holds a NUL or an unpaired surrogate fails the call with `tool` and the sentence
`A lease key is not valid text: it holds a NUL or an unpaired surrogate.`, which a model that made
the call [reads](../driver-inference/README.md#failed-calls) and the trace keeps, but a TypeScript
task that catches the failure [sees](../driver-typescript/README.md#failed-calls) only its code,
`tool`. A store that fails, such as a database that does not answer, fails the call with `tool`
and no text.

A lease has no owner. Nothing but `lease/release` or its expiry ends it: a run that ends, fails, is
cancelled or is interrupted keeps the leases it took. The time-to-live must cover the whole interval
from the claim to the end of the work on the item, so that the lease cannot expire while the work
goes on. A polled source claims during its poll, before the workflow's run is admitted. The run can
then take as long as its task took to open, which can include waiting for capacity, plus its
timeout, the `timeoutMs` [limit](#server-settings). A run that fails without releasing
keeps its item claimed until the lease expires, and the item can be delivered again from the first
poll after that, so the time-to-live is also the least delay before the item is tried again. With `--memory`
leases are lost when the server stops; in the [database](#database) they are kept across a
restart, and expiry follows the server's clock.

A claim can fail after it has won its keys: when its output pushes the run over its byte budget, or
the caller's deadline passes during the call, the call fails and the keys stay held until they
expire. Do not clean up by releasing every key the claim asked for: a lease has no owner, so that
would also free the leases of other runs.

The namespace `lease` belongs to these tools, so a [connection](#connections) named `lease` is
refused with
`Reserved for the server's own tools: the connection name at /settings/connections/lease`, and a task
named inside it, such as `lease/claim`, is [refused](#mounted-tasks) too.

A polled source can filter and claim in one call. This one lists open jobs, keys them by their
group so that two jobs of one group are never worked on at once, and delivers at most five whose
group nobody holds. The workflow releases each job's key, `group:<group>`, when it is done with it.

```yaml
# tasks/jobs/claim-open/task.yaml
description: Claim open jobs that no run holds
driver: typescript
input: { type: object }
output: { type: object, properties: { items: { type: array } }, required: [items] }
tools:
  - alias: list
    target: jobs-api/request
  - alias: claim
    target: lease/claim
```

```ts
// tasks/jobs/claim-open/task.ts
export default async function claimOpen(_input: object, { tools }) {
  const { status, json } = await tools.list({
    method: 'GET',
    path: '/jobs',
    query: { state: 'open' },
  });
  if (status !== 200) throw new Error(`Listing jobs answered ${status}`);
  const entries = json.jobs.map((job) => ({ key: `group:${job.group}`, value: job }));
  const { claimed } = await tools.claim({ entries, ttlSeconds: 3600, limit: 5 });
  return { items: claimed };
}
```

A trigger on this source with `overlap: true` polls while earlier runs are still working, and each
poll delivers only jobs whose group no run holds. A poll that wins nothing is an empty poll and
starts no run.

## Key-value store

Every workspace has four host tools for small pieces of runtime metadata that workflows keep between
runs, such as when an item was last looked at, a marker that something was handled or a note about
an item. A trace shows each call with the driver `host` and its full input and output. `kv/get` and
`kv/list` declare [`readOnly: true`](../core/README.md#tool-grants), so the start of each of their
calls carries it; `kv/set` and `kv/delete` do not. The mark is the tools' own claim and enforces
nothing.

| Tool        | Input                                    | Output                                          |
| ----------- | ---------------------------------------- | ----------------------------------------------- |
| `kv/get`    | `{ namespace, key }`                     | `{ found: false }`, or `{ found: true, value }` |
| `kv/set`    | `{ namespace, key, value, ttlSeconds? }` | `{}`                                            |
| `kv/delete` | `{ namespace, key }`                     | `{}`                                            |
| `kv/list`   | `{ namespace, prefix?, after?, limit? }` | `{ entries: [{ key, value }, ...], next? }`     |

The namespace is the manifest's decision, never the caller's. The server refuses a binding of any
of the four tools unless its `with` [pins](../core/README.md#tool-grants) a string `namespace`, and
the run then fails with `tool` before anything runs. The caller, a model included, sees each tool
without a `namespace` property and cannot send one: a call that does fails as `invalid`, or as `tool`
when a test run refuses it. So no
caller chooses a namespace, each binding reaches only the namespace it pins, and two bindings with
different namespaces, even in one task, never see each other's keys. Binding another task as a tool
grants what that task does with its own bindings, which can reach namespaces of its own.

```yaml
tools:
  - alias: get_note
    target: kv/get
    with: { namespace: notes }
  - alias: save_note
    target: kv/set
    with: { namespace: notes }
```

`value` is any JSON value, `null` included, and `kv/set` requires it. `kv/get` answers
`{ found: false }` for a key that holds nothing or whose entry has expired, so a stored `null` reads
back as `{ found: true, value: null }`. `kv/set` replaces both the value and the expiry: with
`ttlSeconds` the entry expires that many seconds after the call, and without it never expires, even
if it did before. Nothing else expires an entry. Deleting a key that holds nothing is no error.

`kv/list` returns the unexpired entries whose key starts with `prefix`, all of them by default, in
Unicode code point order of the key, at most `limit` of them, 100 by default. When more entries
follow, `next` is the last key returned: pass it as `after`, with the same `prefix`, for the next
page. When none follow, there is no `next`. Paging this way returns every key once, apart from keys
set or deleted between the calls, and an entry whose time-to-live runs out between them is not
returned. Every input and output counts against the run's `maxBytes`
[budget](../core/README.md#run-budgets-and-cancellation), 64 MiB unless the [server settings](#server-settings) set another,
so a page of large values can exhaust it. That fails the whole run with `limit`, not only the call,
even when the task catches the call's failure; give a smaller `limit` when values are large.

| Field             | Bounds                                                          |
| ----------------- | --------------------------------------------------------------- |
| `namespace`       | Matches `^[a-z0-9][a-z0-9-]{0,63}$`                             |
| `key`             | A string of 1 to 512 characters, counted as Unicode code points |
| `prefix`, `after` | A string of 0 to 512 characters, counted as Unicode code points |
| `ttlSeconds`      | An integer from 1 to 31,536,000, one year                       |
| `limit`           | An integer from 1 to 1,000                                      |
| `value`           | At most 262,144 bytes as JSON text in UTF-8                     |

A pinned namespace outside its pattern fails the run with `invalid` before anything runs. A call
outside the other bounds, or with any other property, fails as `invalid` before it reaches the
store, except a value over its size: that call fails with `tool` and the sentence
`The value is too large: its JSON text may hold at most 262,144 bytes in UTF-8.`, which never
quotes the value. A key, `prefix` or `after` that holds a NUL or an unpaired surrogate fails the
call with `tool` and the sentence
`A key, prefix or after is not valid text: it holds a NUL or an unpaired surrogate.` A model that
made the call [reads](../driver-inference/README.md#failed-calls) either sentence, and the trace
keeps it, but a TypeScript task that catches the failure
[sees](../driver-typescript/README.md#failed-calls) only its code, `tool`. A store that
fails, such as a database that does not answer, fails the call with `tool` and no text.

With `--memory` entries are lost when the server stops; in the [database](#database) they are kept
across a restart, and expiry follows the server's clock. Each `kv/set` also removes every expired
entry, so they do not accumulate.

The server keeps its own entries in namespaces with a `/`, out of every task's reach: the
[deployed commit](#deploying) in `quasit/deployment`, the [settings document](#settings) in
`quasit/settings`, the [draft](#drafts) in `quasit/draft`, the last version given to it in
`quasit/draft-versions` and the [token counts](#http-api) in `quasit/tokens`.

The namespace `kv` belongs to these tools, so a [connection](#connections) named `kv` is refused
with `Reserved for the server's own tools: the connection name at /settings/connections/kv`, and
a task named inside it, such as `kv/get`, is [refused](#mounted-tasks) too.

Nothing here can serve as a lock: there is no set-if-absent or compare-and-set, and when two runs
set one key, the last one wins. Use [leases](#leases) to keep two runs off the same work.

A cooldown skips an item that was looked at within the last day. The entry under the item's ID
expires a day after it was set, so `kv/get` finds it only within that day.

```yaml
# tasks/review/check-item/task.yaml
description: Look at an item unless it was looked at within the last day
driver: typescript
input: { type: object, properties: { id: { type: string } }, required: [id] }
output: { type: object, properties: { skipped: { type: boolean } }, required: [skipped] }
tools:
  - alias: last_seen
    target: kv/get
    with: { namespace: review }
  - alias: mark_seen
    target: kv/set
    with: { namespace: review }
```

```ts
// tasks/review/check-item/task.ts
export default async function checkItem({ id }: { id: string }, { tools }) {
  const { found } = await tools.last_seen({ key: `seen:${id}` });
  if (found) return { skipped: true };
  // ... look at the item ...
  await tools.mark_seen({ key: `seen:${id}`, value: true, ttlSeconds: 86400 });
  return { skipped: false };
}
```

## Failure notification

```json
{ "server": { "onFailure": "ops/notify-failure" } }
```

`onFailure` in the [server settings](#server-settings) names a task, the failure task. Each notice
goes to the failure task the settings name when it is sent. Without `onFailure` the server reports
nothing and logs only the lines described above.

A failure task that names no deployed task is broken. Start-up never fails for one, so the settings
can be repaired through the API, and nothing is notified while it is broken. Whether it is broken
is worked out again at start-up, for every stored document and for every
[pull](#pull-a-newer-commit). When it becomes broken the server logs one `failure task broken` line at
`level: "error"` with `code` `unknown_task`, and `problems` lists it as
`{ "path": "/settings/server/onFailure", "code": "unknown_task", "message": "Unknown task at /settings/server/onFailure" }`.
A `PUT` refuses `400` `invalid` a failure task that is new or changed and names no task, with
`Unknown task at /settings/server/onFailure`; a broken one sent back unchanged is stored and stays
broken. A pull is refused when its candidate lacks the task a working failure task names, and not
for one that is already broken.

The server reports a failure by starting one ordinary recorded run of the failure task, whose
summary has `origin: "failure"` and, when the notice has a `runId`, `failedRun` with that ID, as
[`GET /runs`](#http-api) shows. Its input is exactly one of these objects, with no error message,
payload, item, cursor or setting:

```text
{ "event": "run failed", "task": "<task>", "runId": "<run ID>", "code": "<error code>", "workflow": "<workflow ID>", "name": "<workflow name>" }
{ "event": "run refused", "task": "<task>", "workflow": "<workflow ID>", "name": "<workflow name>", "runId": "<run ID>", "code": "<error code>" }
{ "event": "source failing", "task": "<task>", "workflow": "<workflow ID>", "name": "<workflow name>", "source": "<source task>", "code": "<error code>" }
{ "event": "run interrupted", "task": "<task>", "runId": "<run ID>", "workflow": "<workflow ID>", "name": "<workflow name>" }
{ "event": "workflow broken", "workflow": "<workflow ID>", "name": "<workflow name>", "code": "<rule code>" }
{ "event": "connection broken", "name": "<connection name>", "code": "<problem code>" }
{ "event": "pull refused", "code": "<refusal code>", "from": "<deployed commit>", "to": "<candidate commit>" }
```

`task`, where a notice has it, is the task the run ran or the workflow starts. A notice about a run
that a workflow started carries the workflow's ID as `workflow` and its `name` when the run started;
any other run's notice has neither.

- `run failed`: a run that a workflow or the [HTTP API](#http-api) started ends with any error,
  including `timeout` and `cancelled`. Each run notifies once, when its result is known.
- `run refused`: the engine does not admit a run that a workflow asked for. `runId` is present when the
  refusal carries one. Only the change to refusing notifies: after the first refusal, a workflow
  notifies again only once one of its runs has been admitted, because a polled workflow asks for the
  same batch on every tick.
- `source failing`: a poll fails while the workflow's stored state holds no error from the poll
  before. A source that stays down notifies once, and the first failure after a successful poll
  notifies again. A poll that shutdown cancels changes nothing. A poll that fails with `cancelled`
  for any other reason is a failed poll like any other.
- `run interrupted`: a run in history has no outcome at start-up, because the process that ran it
  ended without recording one, for example when it was killed. Before any workflow starts and before
  the engine admits work, the server marks each such run as interrupted and starts one notification
  for it. Start-up fails, naming this stage, if the runs cannot be marked. A run is marked once, so
  a later start does not report it again, and a server that stops after marking a run and before
  its notification has run loses that report.
- `workflow broken`: an enabled workflow has become [broken](#broken-workflows). `code` is the rule's.
  It notifies once, and again only after the workflow has been fixed or disabled in between.
- `connection broken`: a [connection](#connections) has become broken. `code` is the problem's. It
  notifies once, and again only after the connection has been fixed or removed in between.
- `pull refused`: a [pull](#pull-a-newer-commit) is refused with `not_fast_forward`, `rejected` or
  `unavailable`. `to` is present once the ref has been resolved. Every refusal notifies.

Nothing whose `task` is the failure task is reported, whether its run was started by a
notification, by a workflow or through the API, so a failing failure task produces log lines and no
further run. Each notification logs `notification sent` at `level: "info"` or `notification failed`
at `level: "error"`, with the `event`, the `runId`, `workflow` and `name` it is about where it has
them, the failure task's own run as `notificationRunId` when there is one and, for a failure, the
`error` code. Nothing retries a notification. A run that fails after shutdown has begun cannot notify,
because the engine admits nothing, and the attempt logs `notification failed` with `closed`.

## Server settings

`server` of the [settings document](#settings) holds the server's own settings. Without it, or with
an empty object, every setting has its default.

```json
{
  "server": {
    "limits": { "timeoutMs": 3600000, "maxTokens": 4000000 },
    "captureConversation": true
  }
}
```

| Key                   | Meaning                                                                                                                                                           |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limits`              | Optional. Ceilings for every run, by the engine's limit keys. Each is a nonnegative integer                                                                       |
| `captureConversation` | Optional. `true` records every message each inference task exchanges with its model. Default `false`                                                              |
| `maxSessions`         | Optional. Concurrent inference sessions for the whole process, from 1 to 2147483647. Default 8                                                                    |
| `onFailure`           | Optional. The task that [reports each failure](#failure-notification). Default none                                                                               |
| `publisher`           | Optional. `{ "name", "email" }`, both required: the author and committer of each commit a [publish](#publish-a-draft) writes. Default `Quasit <quasit@localhost>` |

A [test run](#test-runs) records every conversation whatever `captureConversation` says.

A `publisher` name or email is held to the rule the catalog
[writes a commit](../catalog/README.md#writing-a-commit) by, and one that breaks it is refused with
that rule at its path, as in `Expected no control character, < or > at /settings/server/publisher/name`:
it must not be empty, hold a control character, `<` or `>`, start or end with an ASCII space or one
of `. , : ; " \ '`, or be anything but well-formed Unicode with no noncharacter.

Each limit given replaces the engine's [default ceiling](../core/README.md#run-budgets-and-cancellation) for
every run, higher or lower. A manifest can still only lower it for its subtree, except
`maxConcurrency`: a manifest sets that for its own invocation, and a child can go back up to the
ceiling. The server opens the inference driver with its per-prompt ceilings at the largest it
accepts, 2147483647, so the run's limits are the ones that apply, whatever the settings set now or
later. A limit left unset is the engine's default ceiling, so an inference task is then held to
30 minutes, 10,000 model requests and 100,000 tool calls per run.
A TypeScript task can make at most the tool calls `maxToolCalls` leaves it when it starts, plus one.
Each call the engine refuses fails with `limit`, which the task can catch; when other tasks in the
run spend the budget after it starts, it can catch several. Each live TypeScript task holds a worker
of about 14 MiB: 73 live workers measured 1.1 GB resident. `maxConcurrency` bounds one invocation's
calls, not the run's, so a tree that fans out at every level multiplies, and only `maxToolCalls`,
`maxDepth` and each invocation's `maxConcurrency` bound how many workers are live at once.

Every inference task holds one session while it runs, and a task that finds all of them in use waits
for one, first in, first out, within its caller's deadline. Its own timeout starts again once it has
its session. Inference tasks that call inference tasks can fill every session with callers waiting on
their callees, which then wait until their deadlines. `maxConcurrency` bounds the calls each task
invocation has in flight, not the run: a task fanning out to inference tasks holds up to that many
sessions, and each of them can call further inference tasks of its own. Several runs share the cap
too. Raise `maxSessions` before raising `maxConcurrency` or running wide fan-outs at the same time.

Every setting applies without a restart, once a write is stored. A run takes the limits and
`captureConversation` applied when it starts and keeps them, its nested calls included, until it
ends. `POST /runs` reads its body up to the `maxBytes` applied when the request arrives. A changed
`maxSessions` reaches the running inference driver at once: a lowered cap closes no session, and a
waiting task gets one only once fewer than the new cap are open. An unset `maxSessions` is the
default, 8. A publish reads `publisher` when it writes its commit, so a change applies to the next
publish.

## Settings

The server keeps one settings document: the workflows a deployment runs, the connections it
reaches and its server settings, changed through the [HTTP API](#http-api) with no commit and no
restart. The server runs the document's [workflows](#workflows), [connections](#connections) and
[server settings](#server-settings).

```json
{
  "workflows": [
    {
      "id": "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11",
      "name": "tickets-quick",
      "task": "support/sweep-tickets",
      "trigger": { "source": "schedule", "with": { "cron": "0 * * * *" } },
      "input": { "mode": "quick" },
      "enabled": true
    }
  ],
  "connections": {
    "tickets-api": {
      "driver": "http",
      "baseUrl": "https://tickets.internal.example",
      "auth": { "header": "Authorization", "secret": "tickets-token" }
    }
  },
  "server": { "limits": { "timeoutMs": 3600000 }, "captureConversation": true }
}
```

Each of the three keys may be left out of a write and is always present in an answer, as `[]`, `{}`
and `{}`. A workflow has a `name` of 1 to 100 characters with no control character and no white
space at either end, unique among the workflows, a `task` name, one `trigger` with `source`, `every`,
`with` and `overlap`, checked as the [catalog](../catalog/README.md#manifest) checks a trigger's
shape, an optional `input` object and a required `enabled` boolean. Its `id` is a lower-case UUID, unique among the
workflows; a workflow written without one is given one, and one that is sent is kept. An optional `folder`, such as
`support/tickets`, files the workflow for people: one to eight parts joined by `/`, each a valid name by the rule a
workflow's `name` follows, so neither end is a `/` and no part is empty. Without it the workflow is at the top level,
and an empty string is refused. The server keeps it as sent and reads it for nothing else: it is in no run, log line
or metric, and names stay unique across folders.
`connections` maps each connection's name to its [entry](../connections/README.md#entries) and
`server` holds the [server settings](#server-settings), where `onFailure` must be a task name. Every workflow's shape is checked, and an enabled workflow's fit to the tasks as
[Workflows](#workflows) describes. A connection is checked as [Connections](#connections) describes,
which contacts nothing. Every other key is refused, and everything else is kept
as sent. A document may nest objects and arrays at most 32 levels deep, counting the document
itself as the first; a deeper one is refused as `Expected at most 32 levels of nesting in
/settings` before anything is stored, because the server could not compare it with the stored one.

The document is kept with its `version`, 0 for a server that has stored none, when it answers the
empty document, and one more with every write. Like the [deployed commit](#deploying), it lives in the
server's key-value store, in memory or in the [database](#database), under a namespace,
`quasit/settings`, that no task can bind, and only a server that holds the database's lock writes
it. A document of a few hundred kilobytes is fine: the store sets no size limit on a value, and a
write's body is read up to 1,048,576 bytes.

`GET /settings` answers the stored document with its `version` and `problems`, as the
[API document](#api-document) describes the answer and the refusals. `problems` lists a [workspace that does not load](#a-workspace-that-does-not-load) first, then the
[broken workflows](#broken-workflows), [connections](#connections) and
[failure task](#failure-notification), and is empty when none is. `PUT /settings`
takes `{ "version", "settings" }`, with the version the client read, and replaces the whole
document; `problems` is not part of the document and is refused inside `settings`. Writes run one
at a time, in one queue with [pulls](#pull-a-newer-commit), so of two written on one version
exactly one applies. The [API document](#api-document) gives the body, the answers and the
refusals, status by status.

A write may also carry `"secrets": { "<name>": "<value>", ... }`, the [secrets](#secrets) to set
with the document, so that a connection and the secret it names are stored under one version
check. Each name follows the rule of a secret's name and must be the `auth.secret` of a connection
of the document written, so a write never sets a secret that no connection names. Each value
follows the rule of a secret's value. The secrets are not part of the document: no answer, export
or log line carries a value. In the write's turn in the queue the version is checked first, then
the document as for any write, with each secret the write sets counted as set, so a new or changed
connection that names one is not refused as broken. Only then are the secrets set and the document
stored, and the connections are built with the new values before the write is answered. A conflict
or a refusal sets no secret. An empty `secrets` is the same as none.

A stored write answers `200` with the new version, the document as stored, IDs given, and
`problems`, and is logged as `settings stored` with the version, and with `secrets`, the number of
secrets set, when the write set any. A write that carries secrets to a server whose
[secret store is off](#secrets) is refused `403` `secrets_off`, with the message
`PUT /secrets/<name>` gives. A body is checked against the API document first, so a body or a
document of the wrong shape, such as an unknown key, a value of the wrong type or a required key
left out, is refused `400` with the document check's message, such as
`body/settings/workflows/0 must NOT have additional properties`. Its path stops before the first
key the document does not name, so neither a key the format does not define nor a connection's or
a secret's name is repeated, unless the name is itself a key the document names, such as
`header`. Then the document is checked as a settings file is, and a write that
breaks one of those rules, such as `Duplicate workflow name at /settings/workflows/1/name`, an
enabled workflow that the [check](#workflows) refuses, a connection that
[Connections](#connections) refuses or a secret that no connection names, as
`Expected only secrets that a connection names at /secrets`, is refused `400` with the settings
code's message, which names the JSON path and the rule and quotes no value; a connection name that
breaks the name rule is reported as `Invalid connection name at /settings/connections`. Every `400`
is logged as `settings refused` with the message as `reason`. A store that cannot be read or
written is `503` `unavailable`, and a secret that cannot be set leaves the document unwritten. The
secrets and the document are kept in two stores with no shared transaction, so when the document
cannot be stored after its secrets were, the secrets stay set, and the stored connections that
name them send the new values.

[`quasit settings export`](../client/README.md#move-the-settings) prints a server's document, and
[`quasit settings apply <file>`](../client/README.md#move-the-settings) writes a file's document
over the version it reads with `GET /settings`, so the settings of one server move to a file or to
another server, workflow IDs included. Applied to another server, the document is a write like any
other, refused when it holds an enabled workflow or a connection that is broken there and that the
server does not already hold unchanged, whereas `--settings` starts with it and lists the problems.

A server that keeps history in memory starts with the empty document, or with
`--settings <file>` with the file's: start-up stores it as version 1. The file holds the
`settings` object, in JSON-compatible YAML with no aliases, custom tags or duplicate keys, so JSON
works too. A file
that is missing, cannot be read or breaks a shape rule fails start-up with a message that names the
file and, for a rule, the path in it, such as
`/srv/quasit/settings.yaml: Duplicate workflow name at /workflows/1/name`, and quotes no value
and no key the format does not define. A workflow of the file that does not fit the tasks is
[broken](#broken-workflows), and so is a connection that cannot be built, and neither fails anything. A database
keeps the document it was given, so `--settings` without `--memory` is a usage error. The output
of `quasit settings export` redirected to a file is such a file.

## Connections

The server's connections are the `connections` of the [settings document](#settings), each a name
and an entry for a [driver](../connections/README.md#entries), and a connection publishes its tools
inside its own name, such as `tickets-api/request`. A stored document applies them before the `PUT`
is answered, with no restart. Each run uses the connections offered when it starts, its nested calls
included, until it ends. An entry that is structurally unchanged, key order ignored, keeps the
connection it built, an MCP session included. One that is changed or removed is no longer offered,
and is closed once every run that started with it has ended, and at the latest at shutdown.
Building a connection contacts nothing.

A connection is broken when it cannot be built with the server's [secrets](#secrets), because the
secret it names under `secret` is not set, does not decrypt or cannot be read with the store off,
or when a deployed task takes its name: a [mount](#mounted-tasks) of that name, or a task named inside its namespace. A broken
connection stays in the document and is not offered: a run that binds one of its tools fails as
`unavailable`, as does a binding to it in a [check](#http-api), not as an unknown tool. Start-up
never fails for one, so the settings can be repaired through the API. Which connections are broken
is worked out again at start-up, for every stored document, for every
[pull](#pull-a-newer-commit) and for every write of a secret. Each that becomes broken logs one `connection broken` line at
`level: "error"`, with its `name` and `code`, and is [reported](#failure-notification) once.
`problems`, beside the [broken workflows](#broken-workflows), lists each as
`{ "path": "/settings/connections/<name>/...", "code", "message" }`, where `code` is
`secret_missing`, `secret_unreadable`, `secrets_off`, `taken_by_mount` or `taken_by_task`, and the
message, such as
`Secret tickets-token for connection tickets-api is not set at /settings/connections/tickets-api/auth/secret`,
names the connection and the secret but no value.

A `PUT` refuses `400` `invalid` a connection that is new or changed and would be broken, and the
removal of a connection, or a rename, while a deployed task binds one of its tools, with
`A deployed task binds a tool of the connection at /settings/connections/<name>`. A broken
connection sent back unchanged is stored and stays broken. A name of the server's own tools, `kv`
or `lease`, is refused for its shape, as
`Reserved for the server's own tools: the connection name at /settings/connections/kv`. A pull is
refused when its mounts or task names take the name of a working connection, and not for a
connection that is already broken.

## Secrets

The server keeps secret values by name, set and removed through the [HTTP API](#http-api) with no
restart and never read back. A name is 1 to 64 of `A-Z`, `a-z`, `0-9`, `_` and `-`. A value is
text that can be sent as a header value: visible ASCII characters and spaces between them, at
least one character.

```sh
curl -sS -X PUT -H 'Content-Type: application/json' \
  -d '{"value":"Bearer made-up-token"}' http://127.0.0.1:8081/secrets/tickets-token
curl -sS http://127.0.0.1:8081/secrets
# {"enabled":true,"secrets":[{"name":"tickets-token","updatedAt":1767225600000}]}
curl -sS -X DELETE http://127.0.0.1:8081/secrets/tickets-token
```

- `GET /secrets` lists each secret by its name, sorted, with the time of its last write, and marks
  one whose stored value cannot be decrypted, as the [API document](#api-document) describes the
  answer and the refusals. It never answers a value, a ciphertext, a length or a digest.
- `PUT /secrets/<name>` with `{ "value": "..." }` creates or replaces the value and answers `204`,
  logged as `secret set` with the `name`, as the [API document](#api-document) describes the body,
  the answers and the refusals. A body is read up to 65,536 bytes, and a larger one gets `413`
  `limit` before it is checked.
- `DELETE /secrets/<name>` removes it and answers `204`, also when there is none, logged as
  `secret deleted` with the `name`, as the [API document](#api-document) describes the answers and
  the refusals. A body sent with it is not read.
- A name that breaks the rule, and a `PUT` whose body is not an object, has no value, a value
  that is not text or not a header value, or any other key, get `400`
  `{ "code": "invalid", "message": "<rule>" }` from the API document's check, such as
  `body/value must be string`, logged as `secret refused` with the message as `reason`. The
  message quotes neither the value nor the name.
- `503` `unavailable` when the store cannot be read or written. The server stays up. A write
  answered so may still be applied by the database later, as the [database](#database) describes.

A connection names a secret under `auth.secret` and sends its value as the header. A `PUT` or
`DELETE` builds again each connection whose secret it changed before it answers, so the next run
uses the new value with no restart and no write of the settings. A secret can also be set with
the [settings write](#settings) that names it, under that write's version check. A connection
whose secret is not set is [broken](#connections) with `secret_missing`, one whose value does not
decrypt with `secret_unreadable`, and every connection that names a secret with `secrets_off`
while the store is off. The server reads no secret from its environment.

With `--memory` the values are kept in memory, in the clear, and are gone when the process ends, so
its connections that name a secret start broken until it is set. That server neither needs nor
reads `QUASIT_ENCRYPTION_KEY`.

With a database, the values are kept in it, each sealed by `src/sealing/` as a Flattened JWE
([RFC 7516](https://www.rfc-editor.org/rfc/rfc7516)), which the `jose` library writes and opens, and
stored as its JSON text. The text is encrypted with `A256GCM` under a content key made for it alone,
which is wrapped with `A256KW` under the server's key. The protected header is `alg`, `enc` and
`kid`, the key's name, here `secrets`; a JWE with any other header or algorithm does not open. The
secret's name is the context, the JWE's additional authenticated data, so a value moved under
another name does not open. The database keeps the string and knows nothing of what it is.

The key is what `QUASIT_ENCRYPTION_KEY` holds as standard base64 of exactly 32 bytes, such as the
output of `openssl rand -base64 32`. The executable reads the variable once, before the server is
loaded or reads its options, and deletes it from `process.env`, so no child process inherits it and
no code that reads `process.env` sees it. The deletion does not erase the process's initial
environment: on Linux, code in the server's own process and other processes of its user can still
read the key through `/proc/<pid>/environ`. A sandboxed task has no file access, so it cannot. The
key is a secret like `DATABASE_URL`: no log line, message or answer quotes it.

- Set to anything else, including the empty string, a line break or the URL-safe alphabet, it
  fails start-up with `QUASIT_ENCRYPTION_KEY is not the base64 of exactly 32 bytes`, and the
  server exits with status 1.
- Not set, the server starts and runs with the secret store off: `GET /secrets` says so with
  `enabled: false` and lists no secret, and `PUT` and `DELETE` answer `403`
  `{ "code": "secrets_off", "message": "The secret store is off: set QUASIT_ENCRYPTION_KEY to keep secrets" }`
  before the request is checked or its body read.
- A stored value that does not open with the key, because it was written under another key or
  what it holds was changed, is listed as `unreadable` and fails nothing else. Setting it again repairs
  it. There is no key rotation: changing the key means setting every value again.

The encryption protects the values in the database, its dumps and its backups. It does not protect
them from anyone who can reach the API: such a client cannot read a value back, but it can point a
connection at a URL of its choosing and receive the value in the connection's header, as
[Trust](#trust) says.

## Durable journal records

A durable execution library stores whatever a workflow receives, what each of its steps returns and
what either throws, in the clear, in its own tables and so in the database's log and backups.
`src/durable/` holds what a run has to hand it instead: one sealed string, or a small value that
says nothing of the run's content. Only a [server of saved
tasks](#serve-saved-tasks) uses these modules, with a key derived from `QUASIT_ENCRYPTION_KEY`.

- **Sealing.** A record is sealed as a [secret](#secrets) is, as the JSON text of a Flattened JWE. A
  ring holds the keys by name: its current key seals, and any older one it still has opens what it
  sealed. The `kid` is the key's name, and the context is the record's lineage, the ID that a run
  and its forks share, its path, its kind and its schema version, a positive integer. That of a record that a
  step keeps also has the number that the library gives the step and the step's whole name, so a saved step
  that was moved or renamed does not open. An envelope and a run's result have neither. All of these
  are in the clear in the string. A record does not open once what it holds was changed, it was cut
  short or it was moved to another of these: it is refused as `record_unreadable`, or as
  `record_too_large` when it is too long for where it is opened. One whose key name is not in the
  ring, because the key is gone or the name was changed, is refused as `record_key_missing`.
- **Encoding.** A record is the text that `JSON.stringify` writes, except that a negative zero is
  written as `-0`. A value that came through core's `snapshotJson` reads back the same; one that did
  not may read back differently. A value nested more than 1,000 deep is refused as `record_invalid`.
- **Ceilings.** They are on the encoded text, in bytes. The least that a value can take is counted
  before any text is built, and one over its ceiling is refused as `record_too_large`. So is a
  sealed string: before it is parsed when it is longer than a record at the ceiling can be under the
  longest key name, and otherwise once it is opened and its text is over the ceiling. A record is
  always shorter than its sealed string. A ceiling bounds the text that is stored, not the work done
  before a refusal. Whoever seals or opens a frame names its ceiling. The encoded text can be longer
  than what it came from, since a number such as `1e20` is written out in 21 digits.
- **Frames.** Each record is a frame of one kind: a run's `envelope` and `discovery`, a call's `open`,
  `enter`, `result` or `close`, and a model request's `ask` and `answer`. All but the first two hold what core
  records at that kind of step, and `at`, the time when the step took its position: for an `open` and a `result`
  that is when the call was issued, for an `ask` and an `answer` when the request was, for an `enter` when the
  time of the task began, for a `close` when it ended. An `enter` has only that and `deadlineAt`, until when the
  task may run, both in whole milliseconds. A frame is checked against its kind's schema when it is written and when it is read. A
  `result` has a tool's text only if the call failed with `tool`, of at most 1,024 UTF-16 units. A
  refusal names the rule that was broken and quotes nothing of the frame. All kinds share one schema
  version, now 11, and a frame of another version does not open. Only the argument of a
  [run of saved tasks](#starts-of-runs-of-saved-tasks) has its own, now 1, so that a change of the others leaves
  it readable. The server adds one member of its own to what
  core records: `timeRefusal: true` in the `open` of a call that was refused because its caller's time was
  over, which core does not get back. Any other `open` lacks it, and no other kind may have it, nor the root.
- **Requests to models.** An `ask` says what one request asks: its number among those of its task, from 0, the
  `provider` and the `model`, whether it is for a `summary`, the reason of a `retry`, the options, system prompt and
  tools as its `head`, and the messages. Only what differs from the request before it is kept: a `head` that is the
  same is left out, and of the messages only those after the first `kept` ones, which both begin with. So the
  conversation is all `messages` in order, each after the `kept` of the one before. An `ask` has no
  header, address, credential or ID of a session. An `answer` is one of the three that the
  [driver](../driver-inference/README.md#recorded-answers) makes, or how the request failed. Both are of the
  request alone, so `maxBytes` does not bound them: each may take 16 MiB, for which the step has 25,231,360 bytes.
- **Calls that were handed over.** A `result` with the code `timeout` or `cancelled` has `handedOff: true` if the
  request of the call to a [connection](#a-check-before-each-request) was handed over to be sent, so that it may have
  taken effect. That also holds if the whole answer came too late, or if the task returned without waiting for the
  call. An `answer` has it likewise. It lacks the mark if only the session was set up, the tools were listed or the
  call was refused before it was sent. Core does not get the mark back, and a task is told nothing of it.
- **Receipts.** The server adds one to the `result` of a call that acted on the
  [private state](#sources-of-tools) of a test run, as `operation`, and core does not get it back either. It is
  there whatever the result says, since a call can run out of time or of bytes after it was applied. It has the
  time at which the call was applied, how many operations of the run were applied before it, the SHA-256 of its
  input's text, and how the operation ended: the SHA-256 of its output's text, or the code it was rejected
  with. That of a claim has the key, the ID, the expiry and the position of each win, and that of a release the
  key and the ID of each win it was for, an empty list when there is none. A run is refused as `record_invalid`
  if a call has no receipt that cannot have ended so without, or if the receipts are not in the order of their
  times. A receipt is checked against its call, its input and its result, and not whether the run could have
  come to it in the state that it found. Nothing but the sealed record has a receipt: no task, trace, log or
  error.
  `restoredOperations` applies the recorded calls to a new private state before anything is evaluated, each at
  the time, in the order and with the lease IDs of its receipt. The state goes on from the last of these times.
  A call that does not do again exactly what its receipt says ends that with core's `ReplayError`, which no
  task can catch. The server does not call it yet, since a run that has saved any step is not evaluated again.
- **Envelopes.** `sealEnvelope` and `openEnvelope` name the ceiling themselves, since a run's own limits
  are known only once its envelope is open. It is 134,217,728 bytes for every run: 64 MiB for the largest
  input and as much again for all else, which is above all the test plan, the revisions and the terms.
- **Step names.** A step is stored under two versions, its path, a tag and a keyed digest of its
  subject, which reveals nothing of it. The tag is the step's kind, `enter`, `result`, `close`, `ask` or `answer`, and
  for an open it is `call` when a result belongs right after it, stored or not, and `open` when the call
  has a close, as a task's has. So the names alone tell which calls were opened and have no result, and which requests
  no answer. The versions are the server's epoch and core's
  `journalProtocol`, both positive integers. The subject is all that
  [core](../core/README.md#evaluating-a-run-against-a-journal) puts in it: the alias, the target, its
  revision, the mode, whether the call has a result, the exact input, whether that conflicts with a pin, a
  refusal and an outcome. Two steps that differ in any of these, in the sign of a zero too, have different names. All but the digest is stored in the clear, and two steps
  of one lineage with the same subject have the same digest. The digest's key is derived from the key
  that sealed the run's envelope, so the names of a run's root can be checked after another key
  became the current one, as long as the ring still has the first.
- **Journal.** `openJournal` answers core's `Journal` for the run that calls it, over the library's steps. The run's
  first step, 0, is its [discovery](#sources-of-tools), what the sources of its tools list, which is recorded also
  when it has none. Core's position `n` is step `n + 1`. The journal can be given the names of saved steps, and
  refuses those that do not begin with the discovery, or that have a name of another form, with core's `ReplayError`.
  An evaluated run gives it none, since it has saved none. It times each step by the clock that the run's own time is
  counted by, which a change of the system clock does not move while the attempt goes on. A record is refused outside
  its own run, where the library would do its work and keep nothing. So is one from an attempt at the run that has
  ended, or that the library stopped, since another attempt may own the run by then. What was settled before the
  cutoff of a [close](#durable-runs) may still be stored, and nothing that the cutoff causes is recorded. A discovery
  is not handed over to be stored after it, so that the next launch begins that run anew. One handed over before can
  still be stored, and then the next launch ends the run as interrupted. If the library ever asks for a step that was
  among the saved names, or for the result of a call whose open was, the call is not made and nothing is stored. The
  run then ends as one that is not repeatable.
- **The journal's ceilings.** They follow from `L`, the most bytes that core lets a value of the run
  have, or the bytes of the root's input when that is more, since core records the input before it
  charges it: `ceil(1.5 × L) + 65,536` for a frame and `2 × ceil(1.5 × L) + 65,536` for a step's subject.
  Core counts the text of `JSON.stringify`, where `-0` is one byte short, and at most every second
  byte of a value is such a zero. A `result` has 131,072 bytes more for a receipt, whose keys are in the
  call's input and so in `L`. The 65,536 bytes hold two texts of 1,024 characters of at most 6
  bytes each and 50,000 bytes for the path and the names: those of the target and its driver, and the
  revision. That room is in bytes of the JSON text, escapes included: a driver's name of 15,000
  NUL characters takes 90,000 and is refused under a limit of 10,000. So what core accepts fits its
  record, with these exceptions:
  - The path and the names take more than their room. The run ends as `record_too_large`. Admission refuses
    what it can foresee of this, which is all but the driver of a source's tool. The
    [discovery](#sources-of-tools) refuses that.
  - The limit is over about 170 MiB, where a record's text could be longer than the longest string. This
    is derived, not tested. [Admission](#admission) refuses any limit over 64 MiB.
- **Errors.** `safeFailure` turns anything thrown into an error with a code from a closed list and
  no other content: no message of its own, stack, cause or payload. The code is kept from the
  server's own failures and from any `Error` named `SafeFailure` that has a code of the list, because
  the library gives a stored failure back as a plain error of that name. Anything else is
  `internal`. The real failure, when it must be kept, goes into a sealed frame.

## Mounted tasks

A workspace can mount another repository's directory of tasks, normally a git submodule, under a
namespace with `mounts.yaml` at its root, as the [catalog](../catalog/README.md#mounts) describes.
The server reads the mounts with the tasks and needs no setting for them. A mounted task binds only
tools in its own namespace or granted to it; tasks under `tasks/` may bind mounted tasks, and a
workflow may start one.

A mount's namespace may not be `kv`, `lease` or the name of a working [connection](#connections). A
mounted task may bind anything inside its own namespace without a grant, so a namespace equal to a
tool source's name would hand the bundle all of that source's tools. The check fails with
`mounts.yaml: The mount name <name> is taken by a connection` or
`mounts.yaml: The mount name <name> is taken by the server's own tools`, and it runs on every read
of the workspace, not only at start-up: for `kv` and `lease` the workspace
[does not load](#a-workspace-that-does-not-load), and a taken name added
to `mounts.yaml` while the server runs fails every run, as a broken task file does, until the file
is fixed. A connection whose name a mount deployed at start-up takes is broken instead.

The same holds for a task, under `tasks/` or mounted, whose name lies inside the namespace of a
connection, `kv` or `lease`, that is whose name before its first slash is one of those, such as
`lease/claim` or `tickets-api/request` beside a connection `tickets-api`. Its name would be the
name of that source's tool too, and a binding to it would then reach the task or fail as ambiguous
depending on what else the run binds. The check fails with
`The task name <name> is inside the namespace of a connection` or
`The task name <name> is inside the namespace of the server's own tools`, at start-up, for a
[pull](#pull-a-newer-commit)'s candidate and on every read of a working tree, and for a connection
only while it works: a connection whose namespace holds a task deployed at start-up is broken
instead. A task named exactly
`kv`, `lease` or like a connection, with no slash, is a task like any other.

## What is read when

The [connections](#connections) and [server settings](#server-settings) change with the settings,
with no restart. The inference driver opens once, without a list of models. Tasks are read again for
every run, so a task added or changed under `tasks/` or a mount runs without a restart. A task's
saved test cases, in a `cases/` directory beside its files, are never read by a run or a check:
only `GET /files` reads them, as text. The catalog accepts
the tasks only as a whole: while any task is invalid the server runs
[none](#a-workspace-that-does-not-load), and a broken task file added while it runs makes every run
fail until the file is fixed. A task whose model Pi does
not know, or whose provider has no credentials, fails only its own run. The `quasit` executable
passes `QUASIT_AUTH_PATH`, when set, to the inference driver as the path of its
[credential file](../driver-inference/README.md#openai-codex-oauth).

When the server [runs a commit](#run-a-commit), the tasks and mounts are read once too, at start-up,
from the [deployed commit](#deploying), and again only by a [pull](#pull-a-newer-commit) or a
[publish](#publish-a-draft).

The [workflows](#workflows) are checked against the tasks at start-up, on every settings write and on
every pull and publish. A change to the working tree is not checked
against them: a workflow whose task no longer fits fails its runs until a write or a restart
checks it.

A [test run under an overlay](#a-test-run-under-an-overlay), like a `POST /check` or a
`POST /tasks` with one, loads the tasks afresh with the overlay over the working tree or the
deployed commit, once for that run or request, and keeps nothing of that load.

## Shutdown

The first `SIGTERM` or `SIGINT` closes the health check and the API and stops every workflow and
admission at once. Runs already admitted, including those the API started, get the grace period to
finish. Then the server cancels what is left, waits for it to stop and closes the connections. A
second signal cancels the remaining runs at once. A poll still in flight is cancelled at once,
because every run is refused from then on: its source's signal aborts, it is logged as `poll
cancelled` and the workflow's state is left as it was. Shutdown still waits for the source's
execution to stop. A poll that had already returned items when shutdown began has its run refused
with `closed`, which is logged as `run refused`, gives the previous cursor back and does not fail
the shutdown. Shutdown waits for failure task runs the way it waits for the runs of workflows. Before the
database closes, it waits for every [token count](#http-api) under way to be stored or to fail. The command
prints a `stopping` line, a `cancelling` line for a second signal and `stopped` at the end, then
exits with status 0. It exits with status 1 after a `shutdown failed` line if a driver fails to shut
down, and after `stopped` when the [database](#database) was lost. With a database, it closes last.
A line that cannot be written, for example after the reader of stdout has gone, is dropped and the
drain goes on.

The server waits for cancelled work to stop. A run whose driver ignores cancellation keeps `close`,
and the process, waiting indefinitely, and so does a workflow whose state store never answers. The supervisor's kill is the backstop, and history then
shows the run as interrupted. The next start marks it, and reports it as `run interrupted` when
`onFailure` is set and the run is not one of the failure task's own.
Set the supervisor's kill timeout above `--grace-seconds`, with room
for cancellation and the history flush. A signal that arrives while the command is still loading,
before it installs its handlers, ends the process with the default action; nothing is open yet.

## Trust

The server assumes a single operator. It grants every tool binding that a workspace manifest
requests, except a [key-value](#key-value-store) binding that pins no namespace, keeps the full input and output of every call in history and lets every run be read. Use
a trusted workspace and protect the [database](#database) like the data it holds. The [HTTP API](#http-api) extends the same trust to
every process on the machine that can reach its port. With `--publish` that includes
[publishing](#publish-a-draft), which writes commits to the repository and moves its branch:
whoever reaches the loopback port can change the code every later run executes. The
[web page](#web-page) is served from the same port and authenticates nobody either: whoever can open
it in a browser can do everything the API allows. That includes the [secrets](#secrets): no route answers a value, but
whoever reaches the port can set a connection's URL and have the server send it the value.

## Embed the host

`openServer({ workspace, ref, memory, settings, overlays, publish, healthPort, apiPort, env, encryptionKey, inference, triggers, log })` opens
the same host in a program. The optional `ref` [runs a commit](#run-a-commit) of the repository at
`workspace`, as `--ref` does, and `overlays` and `publish` are `--overlays` and `--publish`; Start-up refuses `publish` without `ref` with
`--publish keeps a draft of a deployed commit, and a working tree has none`, and with a `ref` that
names no local branch as `--publish` does. `memory: true` keeps history and workflow state in memory, and exactly
one of it and a non-empty `DATABASE_URL` in `env` must be given, as for [the command](#run-the-server).
The optional `settings` is the path of a [settings file](#settings), as `--settings` is, and
without `memory` start-up refuses it.
`env` holds [`DATABASE_URL`](#database); no secret is read from it.
`encryptionKey` is the text of `QUASIT_ENCRYPTION_KEY`, which seals the [secrets](#secrets) a
database keeps; the command takes it out of the process's environment, and a program that embeds
the host should do the same before it loads anything else. The
optional `healthPort` opens the [health check](#health-check) and [metrics](#metrics), and the
optional `apiPort` the [HTTP API](#http-api), on `127.0.0.1` only. `inference` receives the
inference driver options, its per-prompt ceilings at the largest it accepts and the `maxSessions` of
the [server settings](#server-settings) stored at start-up, opens the driver once, and the engine closes
it; when the driver has `stats()`, the metrics read it, and when it has `setMaxSessions`, each
`maxSessions` applied later reaches it. The engine always has the
[lease tools](#leases) and the [key-value tools](#key-value-store), over the database's stores or,
with `memory`, stores in memory. The
optional `triggers` is the [`TriggerStore`](../core/README.md#trigger-state) for workflow state and defaults to the database's,
or with `memory` to a store in memory. The optional `log` receives each workflow, notification, API
run and pull event, and `database lost`, as an object. An exception it throws, or a promise it returns that
rejects, is ignored. The result has the `engine`, the [deployed commit](#deploying), or the commit
start-up read when its files do not load, as `commit`, or `undefined` without one, the counts of the tasks and the enabled workflows it runs as `tasks` and `workflows`, which a
[pull](#pull-a-newer-commit) changes like `commit`, `history` (`postgres` or `memory`),
`healthPort`, `apiPort`, `lost`, a promise that resolves once a lost database has been logged and the server has begun to close without grace, and
`close({ graceMs })`,
which stops the workflows and drains as described above. Each call returns the same promise, and a
later call can only shorten the grace. `serveCommand` is the command above. Give it
`exit`, which ends the process, if it may serve saved tasks: after a status of 1 something can still go on and hold the lock. `taskFormats` and
`connectionDrivers` are the driver registrations the server uses.

## Store

The Postgres stores are in `src/store/`. `openPostgres(connectionString, options?)` opens a [RunStore](../core/src/store/run.ts), a
[TriggerStore](../core/src/store/trigger.ts), a [LeaseStore](../core/src/store/lease.ts), a
[KeyValueStore](../core/src/store/key-value.ts) and a table of [secrets](#secret-store) on a Postgres
server. It uses `pg` and was tested against Postgres 19.

```ts
import { createEngine } from '@quasit/core';
import { openPostgres } from './store/open/postgres.js';

const db = await openPostgres(process.env.DATABASE_URL ?? '');
void db.lost.then(() => stop('lost the database lock'));
await db.runs.interruptUnfinished();
const engine = createEngine({ tasks, drivers, history: { store: db.runs, canRead } });
try {
  // Serve runs. Keep trigger state in db.triggers, leases in db.leases and entries in db.keyValues.
} finally {
  await engine.close();
  await db.close();
}
```

Treat the connection string as a secret. No error the stores throw contains it, nor the host,
user, database, statement or values that `pg` reports. Each failure is a `QuasitError` with a
fixed message: `invalid` for a duplicate run or an append to a run that is unknown, ended or
interrupted, and `unavailable` for anything the database or the connection did. A run ID, a failed run's ID, task
name, trigger ID, lease key, or key-value namespace, key, prefix or `after` that is not well-formed
Unicode or holds a NUL is refused with `invalid` before any query, because `pg` would send a lone
surrogate as U+FFFD, so that two IDs named one row, and Postgres refuses a NUL in text. A run's
commit that is not 40 or 64 lowercase hexadecimal characters is refused with `invalid` before any
query too. The original error is kept as `cause`, which can name the host,
user, database and values, so do not log causes where those must not appear.

### One server per database

`openPostgres` first opens one connection and takes a session-level advisory lock with
`pg_try_advisory_lock` on a fixed key. If another session holds it, the call rejects with
`unavailable` and opens nothing else. Marking unfinished runs as interrupted assumes that no other
writer exists, so run one Quasit server per database. Connect to Postgres directly or through a
pooler in session mode. A session-level advisory lock does not work through a pooler in
transaction mode, which hands each transaction whichever server connection is free, so two Quasit
servers can both obtain it. With the lock held, it checks that the database's encoding is UTF8,
because text in any other encoding cannot hold every string, and otherwise rejects with `invalid`
and `The database encoding is not UTF8`, releasing the lock and leaving nothing open. Then it
applies the schema on that connection and opens a `pg` Pool for the stores.

A decision that must not outlive the lock runs on the lock connection itself, through `decide`.
Every statement on that connection waits in one queue, and a decision has the connection to itself
from its `BEGIN` to its confirmed end. All that its work started is waited for, and any failure
rolls all of it back. Its work has `decisionTimeoutMs`, after which it is rolled back with
`timeout`, or with the failure of an operation that came before. An operation that the work started
and that still has not ended after the `query_timeout` of one statement more costs the server the
connection, and with it the lock. A commit that is not confirmed rejects with `UnknownCommitError`:
all of the transaction may be committed, or nothing. Work inside a decision that asks for the lock connection again, as
through `lockedKeyValues`, is refused with `invalid`, since it would wait for itself.

`lost` resolves if the lock connection ends or fails for any reason other than `close()`, for
example a server restart or a terminated session. It also resolves when the server gives the
connection up itself, because a statement on it was not answered, the begin or end of a decision
was not confirmed, or what a decision had started did not end. The lock is gone and another server
may take it, so stop admitting work and exit when it resolves. It never rejects. `close()` refuses new work on the lock connection, waits
for the work it has, ends the pool, then releases the lock by ending its connection. It is
idempotent. A connection lost while `close()` waits for that work still resolves `lost`; the end
that `close()` itself makes does not. It then
waits until the socket of every connection has closed, which `pg` does not do for the pool's, and
gives them one second in all. A peer that has stopped answering, such as a relay that keeps the
TCP connection open but forwards nothing, keeps a socket open, so after that second `close()`
destroys every socket still open and settles, leaving none behind.

A server whose host dies or is cut off cannot close its connection, so the database keeps its
lock until it notices the dead peer. On the lock session it therefore sets `tcp_keepalives_idle`
to 30 seconds, `tcp_keepalives_interval` to 10 seconds, `tcp_keepalives_count` to 3 and
`tcp_user_timeout` to 60 seconds: the database probes the idle session after 30 seconds and drops
it after three unanswered probes, or once data it sent has gone unacknowledged for 60 seconds. The
lock of a dead server is released about a minute after it went silent, instead of the more than
two hours of the Linux defaults, and until then a replacement server is refused as above.
Postgres ignores these settings on a session that connects over a Unix-domain socket.

The lock connection itself uses TCP keep-alive after 10 seconds idle, followed by the 10 probes one
second apart that Node sets, so a live server notices a silent network partition and resolves
`lost` after about 20 seconds. A session that ends cleanly, as when the database restarts or the
session is terminated, is noticed at once. Until a silent loss is noticed, the stores still write
through the pool. If the database has released the lock sooner, as when it ended the session
during the partition, another server can take the lock and write too, for up to about those 20
seconds.

### Timeouts

| Option                | Default, ms | Effect                                                                                                             |
| --------------------- | ----------: | ------------------------------------------------------------------------------------------------------------------ |
| `connectionTimeoutMs` |       5,000 | How long to wait for a new connection                                                                              |
| `statementTimeoutMs`  |       5,000 | `statement_timeout` and `idle_in_transaction_session_timeout` for every session                                    |
| `decisionTimeoutMs`   |       4,000 | How long the work of one decision on the lock connection may take; four fifths of the statement timeout unless set |

`pg`'s client-side `query_timeout` is one second longer than the statement timeout, so a server
that stops answering cannot hold a caller forever. The server's own timeout normally fires first.

Parameters in the connection string take precedence over what the store sets, because `pg` gives
them priority. So `statement_timeout` in the URL replaces the statement timeout, and `0` disables
it, while `query_timeout` replaces the client-side bound, and `0` there makes every query fail at
once.

A write that fails with the client-side timeout, or because its connection failed, may still be
applied by the database later: the statement was already sent, and the client giving up does not
cancel it. So a run or an event reported as failed may be present in history, and a trigger state
whose `set` failed may be stored after a newer `set` that succeeded, bringing back an older cursor.
A trigger source must therefore tolerate seeing items again.

### Schema

`applySchema(db)` creates eleven tables with idempotent statements: `quasit_runs` (run ID, task,
start time, outcome, end time, the `at` of the run's `ended` event and null until it has one, an
interrupted flag, an event count, the run's commit, null for a run
without one, a test flag, true for a test run and false otherwise, and the digest of the overlay
the run's tasks were read under, null for a run without one, the workflow's ID and name, null for a
run no workflow started, the run's origin, and the ID of the run whose failure it reports, each null
for a run without one), `quasit_run_events` (one row per
event, keyed by run ID and sequence number), `quasit_trigger_states` (one row per trigger ID),
`quasit_leases` (one row per lease key, with its expiry in milliseconds since the Unix epoch),
`quasit_lease_acquisitions` (the leases of [durable runs](#local-writes): one row per lease key, with the
ID of the claim that won it and its expiry in milliseconds since the Unix epoch by the database's clock),
`quasit_kv` (one row per namespace and key, with the value and an expiry in milliseconds since the
Unix epoch, null for an entry that never expires), `quasit_secrets` (one row per secret name,
with a string as `text` and the time of its last write in milliseconds since the Unix
epoch), `quasit_task_revisions` (one row per [task revision](#task-revisions), with the task),
`quasit_run_interruption` (one row per durable run marked as interrupted, with the time of the mark
in milliseconds since the Unix epoch, the [reason](#evaluated-runs), the position and the path of the first
saved step that shows it, and how many do),
`quasit_model_spend` (one row per [charged model request](#admission), with its task, its model and the tokens
that it used, null until they are known) and
`quasit_run_cancellation` (one row per run that somebody [asked to cancel](#requests-to-cancel), with who
asked first, the time in milliseconds since the Unix epoch by the database's clock, and `confirmed` or
`lost`, null while the request is pending).
Events, trigger states, key-value values and tasks are stored as `JSON.stringify` text, not `jsonb`, which
would reject a NUL character inside a string, reorder keys and normalise numbers. JSON has no
negative zero, so `-0` reads back as `0`. There is no migration runner: a change that an
idempotent statement cannot make to an existing table will need one. Concurrent `applySchema` calls can fail, which the lock prevents.

`postgresRunStore(db)`, `postgresTriggerStore(db)`, `postgresLeaseStore(db, now?)`,
`postgresKeyValueStore(db, now?)`, `postgresSecretStore(db, now?)`, `postgresTaskRevisionStore(db)`
and `applySchema(db)` take any `Queryable`, such as a `pg` Pool or Client, for a host that manages its own connections. They take no lock and
set no timeouts.

### Behaviour

Every write is one statement. An append increments the run's event count and inserts the event
in the same statement, an `ended` event setting the outcome and the end time with them, only while the run has no outcome and is not interrupted, so a sealed run
rejects it atomically. The row lock that statement takes orders appends from every connection.
Within one store instance, appends to one run wait for the previous one, so calls that are not
awaited are stored in the order they were made. A failed append fails the appends queued behind
it, so the trace has no gap.

`interruptUnfinished()` marks every unfinished run in one `UPDATE`, so two instances calling it
at once each return a different set of runs. The run store that `openPostgres` returns sends that
`UPDATE` on the lock connection, not through the pool: once the lock session is gone, another
server may hold the lock and have runs in progress, so the call then fails with `unavailable` and
marks nothing, with the message `Lost the database lock` when the loss has been noticed.
`postgresRunStore(db)` sends it through `db`. For the same reason `openPostgres` also returns
`lockedKeyValues`, a second key-value store over the same entries whose statements all run on the
lock connection, for an entry that only the server holding the lock may write. Once the lock
session is gone, every call fails in the same way, and a write the session had already sent dies
with it, even one that a table lock was holding, so it never lands after another server has taken
the lock. A run without an outcome reads as `running` until
it is marked. `list()` yields summaries newest first, by start
time and then by run ID descending. The contract leaves the order open. `set` on the trigger store
replaces the whole state. Within one store instance, `set` calls for one trigger wait for the
previous one, so of calls that are not awaited the last one made is kept when none of them fails.
A failed `set` does not fail the ones queued behind it, since each of them replaces the whole state
anyway.

#### Lease store

The lease store follows the [LeaseStore](../core/README.md#leases) contract. It reads time only
from its `now`, which defaults to `Date.now()`, and sends it as a query parameter: it never calls
the database's `now()`. One server holds the database, so its clock is the only clock that sets
or compares an expiry, and a test can move it without waiting.

A claim is one statement. It reads the keys with their positions from one array parameter, keeps
each key's first position, filters out keys that an unexpired lease holds, takes the rest in order
up to the limit and upserts them with the new expiry. The conflict clause takes over a row only
when its lease has expired, so a claim never extends a lease it lost and, when another connection
won a key in the meantime, the claim loses that key instead of taking it too. The same statement
deletes the expired rows of every other key, so expired leases do not accumulate. Release is one
`DELETE`. An empty list sends no query.

Within one store instance, claims and releases run one at a time in the order they were made, so
a claim sees the result of the one before it and never wins fewer keys than it could have. A
failed call does not fail the ones queued behind it. One store per database is assumed, which the
advisory lock that `openPostgres` takes guarantees. Two stores on one database still never both win
a key, but their concurrent claims can win fewer keys than were free when they started, because a
rival took part of the selection, or fail with `unavailable`, because Postgres aborts one of two
claims whose keys or sweeps cross as a deadlock.

#### Key-value entries

The key-value store follows the [KeyValueStore](../core/README.md#key-value-entries) contract. Like
the lease store, it reads time only from its `now`, which defaults to `Date.now()`, and sends it as
a query parameter, never calling the database's `now()`. An entry whose expiry is at or before that
time is left out of `get` and `list`. The arguments the contract refuses are refused with `invalid`
before any query is sent.

Within one store instance, operations run one at a time in the order they were made, and a read or
a sweep takes its time from `now` when its statement is sent, so a read never returns an entry that
had expired before it became visible. A failed operation does not fail the ones queued behind it.
The time-to-live of a `set` counts from the call, as in memory, even when the statement waits. Every
operation is one statement, so between two stores on one database the last `set` to commit wins.
A `set` upserts its row and, in the same statement, deletes every expired row of every namespace
except the one it writes, so expired entries do not accumulate even when nobody reads them. The
sweep runs after the upsert and skips rows that another statement has locked, so a `set` only ever
waits for its own key, before it holds any row, and concurrent sets that sweep each other's keys
cannot deadlock. A row the sweep skipped is removed by a later `set`.

`list` filters one namespace with `starts_with`, so the prefix is literal, and orders and compares
`after` with `COLLATE "C"`, which is code point order whatever the database's collation is. It
scans every row of the namespace; a namespace with very many keys will need an index that supports
a range scan.

#### Secret store

`postgresSecretStore` keeps a string by name with the time it was set: `list()` gives every row in
code point order of its name, `set` replaces a row and `delete` removes one. This store neither
encrypts nor holds a key. It stores the string it is given as Postgres keeps text: one that holds a
NUL character is refused as `unavailable`, and a lone surrogate reads back as U+FFFD. Its caller
must seal a secret first, as the [server](#secrets) does, which makes a
[SecretStore](../core/README.md#secrets) of this table. Like the lease store, it reads time only
from its `now`. Each operation is one statement.

#### Task revisions

`postgresTaskRevisionStore` keeps loaded tasks by their revision, which is a hash of all that the task
was loaded from. `keep` inserts those that are not there and leaves a stored one as it is, so it can be
repeated and raced. `read` gives the ones that are stored and leaves out the others. Each is one
statement. Nothing deletes a row yet, so the table grows by every distinct revision ever kept.
`openPostgres` does not return this store.

### Tests

Some tests need no server: the contract suites of the stores but the one of leases, and some other
store tests, against PGlite, an embedded Postgres in WebAssembly, and the tests of the write
queues against a fake `Queryable`. PGlite is a development dependency only and never a store for
real data: it serves one session in single-user mode, runs with fsync off, and does not lock its
data directory, so a second instance can open and write the same files. Its `pg` adapter also
breaks a `pg` Pool after any failed query, so the tests use a `pg` Client.

The other tests need a real server. Set `QUASIT_TEST_DATABASE_URL` to an admin URL, and each test
file creates its own database with a random name and drops it afterwards. Without the variable
those tests fail before they connect to anything, and so does `corepack pnpm run check`. The URL
must name a host, a user and a database and have no query; its port defaults to 5432. Those four come
from the URL alone; what else the driver reads, such as `PGPASSWORD`, `PGOPTIONS`, `PGSSLMODE` or its
password file, it still reads.

The tests that launch the durable execution library, under `packages/server/test/durable/`, run as
a Vitest project of their own, `durable`, in as many processes as `vitest.config.mjs` allows, at most
four. Each process launches the library once, on a database it creates and drops, and
holds at most 6 sessions on it: 4 of the library's and 2 of its data source.

A run that is killed or fails can leave databases and login roles behind. So can a durable worker whose
database the server refuses to drop, which Vitest does not report. The name of each is one of four
beginnings, an underscore and 12 hexadecimal digits:

```sql
SELECT 'database' AS kind, datname AS name FROM pg_database
  WHERE datname ~ '^(quasit_(test|latin1)|planted_database)_[0-9a-f]{12}$'
UNION ALL SELECT 'role', rolname FROM pg_roles WHERE rolname ~ '^planted_user_[0-9a-f]{12}$';
```

Drop those that no other run is using, with `DROP DATABASE <name>` and then `DROP ROLE <name>`. Postgres
refuses to drop a database while anything is connected to it, and a role while it owns a database.

```sh
docker run -d --name quasit-pg-test -e POSTGRES_PASSWORD=<password> -p 127.0.0.1:55432:5432 postgres:19
QUASIT_TEST_DATABASE_URL=postgres://postgres:<password>@127.0.0.1:55432/postgres corepack pnpm run check
docker rm -f quasit-pg-test
```
