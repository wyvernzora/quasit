# @quasit/server

The long-lived host for one workspace. It holds one [engine](../core/README.md) for the whole process
instead of one per command, and it registers the task and connection drivers that every host uses. It
has no API yet: nothing starts a run from outside the process. Triggers and an HTTP API will start
runs on the engine it holds.

## Run the server

```sh
quasit serve --workspace <path> [--grace-seconds <n>]
```

`--workspace` is required. `--grace-seconds` is a whole number of seconds and defaults to 25. An
unknown flag, a repeated flag, a bad value or a value that starts with `--` prints the usage line to
stderr and exits with status 2.

The command writes one JSON object per line to stdout. At start-up it prints
`{"level":"info","msg":"ready","workspace":"/abs/path","tasks":1}`, where `tasks` counts the tasks
found at start-up. A start-up failure prints a `level: "error"` line and exits with status 1. The
line carries a message only when Quasit wrote it, such as a field path in `connections.yaml`. Any
other failure, for example from the inference driver or the filesystem, is named by its stage and
its error code, such as `EACCES`. A message quotes no value from the workspace files except names:
keys, connection names and the environment variable named under `secret`, so never put a secret
where a name belongs.

## Workspace configuration

The server reads an optional `quasit.yaml` at the workspace root. Without the file, or with an empty
one, every setting has its default.

```yaml
limits:
  timeoutMs: 3600000
  maxTokens: 4000000
captureConversation: true
```

| Key                   | Meaning                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `limits`              | Optional. Ceilings for every run, by the engine's limit keys. Each is a nonnegative integer          |
| `captureConversation` | Optional. `true` records every message each inference task exchanges with its model. Default `false` |
| `maxSessions`         | Optional. Concurrent inference sessions for the whole process, from 1 to 2147483647. Default 8       |

Each limit given replaces the engine's [default ceiling](../cli/README.md#run-a-workspace-task) for
every run, higher or lower. A manifest can still only lower it for its subtree. The inference driver
has its own per-prompt ceilings of 30 minutes, 64 model requests and 128 tool calls. When the file
sets `timeoutMs`, `maxModelRequests` or `maxToolCalls`, the server raises the matching driver ceiling
to that value, up to 2147483647, and never lowers it, so the engine's limit is the one that applies.

Every inference task holds one session while it runs, and a task that finds all of them in use fails
with `busy`. One run stays within the default with the default `maxConcurrency` of 8, but several
runs share the cap. Raise `maxSessions` before raising `maxConcurrency` or running wide fan-outs at
the same time.

The file accepts the same JSON-compatible YAML as `connections.yaml`: no aliases, custom tags or
duplicate keys. An unknown key or a wrong type fails start-up with a message that names
`quasit.yaml` and the key path. A YAML error names its code, line and column instead.

## What is read when

`quasit.yaml` and `connections.yaml` are read once at start-up. Restart the server after changing
either. The inference driver also opens once, without a list of models. Tasks are read again for
every run, so a task added or changed under `tasks/` runs without a restart. The catalog accepts
the tasks only as a whole: the server does not start while any task is invalid, and a broken task
file added while it runs makes every run fail until the file is fixed. A task whose model Pi does
not know, or whose provider has no credentials, fails only its own run. Pass `QUASIT_AUTH_PATH` as
for [`quasit run`](../cli/README.md#use-a-real-model). `quasit run` does not read `quasit.yaml`.

## Shutdown

The first `SIGTERM` or `SIGINT` stops admission at once. Runs already admitted get the grace period
to finish. Then the server cancels what is left, waits for it to stop and closes the connections. A
second signal cancels the remaining runs at once. The command prints a `stopping` line, a
`cancelling` line for a second signal and `stopped` at the end, then exits with status 0. It exits
with status 1 after a `shutdown failed` line if a driver fails to shut down. A line that cannot be
written, for example after the reader of stdout has gone, is dropped and the drain goes on.

The server waits for cancelled work to stop. A run whose driver ignores cancellation keeps `close`,
and the process, waiting indefinitely. The supervisor's kill is the backstop, and history then
shows the run as interrupted. Set the supervisor's kill timeout above `--grace-seconds`, with room
for cancellation and the history flush. A signal that arrives while the command is still loading,
before it installs its handlers, ends the process with the default action; nothing is open yet.

## Trust

The server keeps the CLI host's single-operator assumptions. It grants every tool binding that a
workspace manifest requests, keeps the full input and output of every call in `history/` and lets
every run be read. Use a trusted workspace and protect `history/` like the data it holds.

## Embed the host

`openServer({ workspace, env, inference })` opens the same host in a program. `inference` receives
the inference driver options derived from `quasit.yaml`, opens the driver once, and the engine
closes it. The result has the `engine`, the start-up task count and `close({ graceMs })`, which
drains as described above. Each call returns the same promise, and a later call can only shorten
the grace. `serveCommand` is the command above. `taskFormats`, `connectionDrivers` and
`workspaceConnections` are the driver registrations the CLI shares.
