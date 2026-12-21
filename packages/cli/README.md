# @quasit/cli

## Run from a workspace

Build with `corepack pnpm run build` at the repository root. Run
`node ../../packages/cli/dist/main.js demo open` from `examples/tickets/`.
The [ticket walkthrough](../../examples/tickets/README.md) shows the other
fixtures and how to inspect the result. The executable is named `quasit`
when installed.

`demo` reads `tasks/` under the current directory and prints a JSON object
with `runId` and `output`. A failed invocation prints a sanitized error code
and run ID to stderr and exits with status 1. If `historyIncomplete` is true,
some events may be missing. Ctrl+C requests cancellation. The host drains
active work before exiting.

`runs` reads only the current directory's [history](../history/README.md).
Use a trusted, single-operator workspace. Each new process treats an
unterminated run as interrupted, even when another process is still writing.

## Run a workspace task

```sh
quasit run support/open-ticket '{"message":"Where is my parcel?"}'
echo '{"message":"Where is my parcel?"}' | quasit run support/open-ticket -
quasit run support/open-ticket '{"message":"Where is my parcel?"}' --chat
```

`run` invokes any task under `tasks/` in the current directory. The input is a JSON
object given as the next argument, read from stdin with `-`, or `{}` when omitted.
Output, failures, `--chat` and Ctrl+C behave as for `demo`. Invalid JSON, a value that
is not an object, stdin over 1 MiB (1,048,576 bytes, the default byte budget for a run,
which the input alone may not exceed) and malformed arguments exit with status 2 before
any run. Ctrl+C while the command waits for stdin exits with status 1 before any run. An
unknown task or an invalid workspace exits with status 1 and a message, without a run ID.

The command loads [`connections.yaml`](../connections/README.md) from the current
directory when it exists. It reads each secret from the process environment and fails
with a message that names a missing variable. The run grants every tool binding that a
workspace manifest requests. The manifest is the reviewed request. A task cannot call a
tool its manifest does not list.

The trace keeps the full input and output of every call: the root, each child task and
each connection tool. For an `http` connection that is the method, path, query and body,
and the status with the response body. For an `mcp` connection it is the arguments and
the result. With `--chat`, the trace also keeps every message each inference task
exchanged with its model. The trace never holds request or response headers, so the
credential stays out, unless a server copies it into a response body. It also omits
tool listings, provisional model text, error messages, which are recorded only as
failure codes, and work done between calls. Protect `history/` like the data it holds.

Do not start `quasit serve` on a workspace while a `quasit run` is in flight there. The
server marks the run as interrupted at start-up and reports it to its failure task, while
the run itself goes on, records its outcome and prints its result as usual, so the report
is false.

The run uses the engine's default ceilings for the whole call tree. A manifest can lower
them for its subtree.

| Limit              | Default                |
| ------------------ | ---------------------- |
| `timeoutMs`        | 1,800,000 (30 minutes) |
| `maxDepth`         | 16                     |
| `maxConcurrency`   | 8                      |
| `maxToolCalls`     | 128                    |
| `maxModelRequests` | 64                     |
| `maxTokens`        | 1,000,000              |
| `maxBytes`         | 1,048,576 (1 MiB)      |

The thirty minutes cover the whole run, including the parent's own work. Each tool call
and each child task counts once against `maxToolCalls`. Each provider attempt counts
against `maxModelRequests`, and its reported tokens, cached input included, against
`maxTokens`. Every input and output counts against `maxBytes`. Each inference prompt also
has the [inference driver's limits](../driver-inference/README.md#limits-and-metrics), such as 64 turns. A
TypeScript task has one second of CPU time and at most 128 calls per execution. Its wall
time is bounded only by the run.

### Use a real model

An inference task names a `provider/model` ID in its manifest. Before the run starts,
`run` starts the [inference driver](../driver-inference/README.md#register-the-driver) with the
models of the tasks that the root can reach. It fails if a model has no credentials. A
run that reaches no inference task needs none. The CLI cannot sign in for you.

- For an API key, export the provider's variable, such as `OPENAI_API_KEY`, before
  running the command.
- For [Codex OAuth](../driver-inference/README.md#openai-codex-oauth), sign in once with the bundled
  Pi CLI and export `QUASIT_AUTH_PATH` with the absolute path of the credential file. The
  command passes it to the driver, which refreshes the credentials in place.

A model request uses the provider account's quota.

## Serve a workspace

```sh
quasit serve --workspace <path> [--state <path>] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]
```

`serve` keeps one engine for the workspace until `SIGTERM` or `SIGINT`, and drains admitted runs
before it exits. It reads `quasit.yaml` for run limits, the inference session cap and conversation
capture, which `run` ignores, and opens the inference driver without a list of models. It writes
run history under `--state` when given, or to the Postgres database that `DATABASE_URL` names.
`run`, `runs` and `demo` always use the current directory and never the database.
The [server](../server/README.md) describes the command, its output and its configuration.

## Embed the inspection commands

Use `runsCommand` in a host that already has a [RunReader](../core/README.md#inspect-a-run).
The host selects a reader for the current principal and supplies the arguments
after the executable name. These handlers don't open a catalog, start a driver,
load credentials or choose a storage location.

```ts
import { runsCommand } from '@quasit/cli';
import type { RunReader } from '@quasit/core';

export async function main(reader: RunReader) {
  process.exitCode = await runsCommand(process.argv.slice(2), reader);
}
```

With a host named `quasit`, use the IDs printed by each step in the next one.

```sh
quasit runs list
quasit runs show <runId>
quasit runs inspect <runId> <invocationId>
```

- `list` streams one JSON summary per line. An empty list prints nothing.
- `show` prints a JSON tree with invocation IDs, revisions, timing, retries,
  outcomes and token usage. When conversation capture is enabled, the tree
  includes the full messages on `kind: "turn"` children alongside
  `kind: "invocation"` children. Protect this output like the chat itself.
- `inspect` prints one invocation as JSON, including captured input and output
  or a failure code. Identical calls have separate IDs. Output may contain
  sensitive data. Check `redactedPaths` before interpreting a null value.

The optional third argument accepts `{ log, error }` and defaults to `console`.
The handler returns 0 on successful inspection, including inspection of a
failed run, 1 for missing records or unavailable history, and 2 for invalid
arguments. Denied records look absent. An interrupted run can include
successful children. An unfinished call has no recorded outcome.

## Inspect a conversation

From `examples/tickets/`, run `quasit demo open --chat` with the
[local shell function](../../examples/tickets/README.md). Find the invocation
ID for `support/classify-message` with `quasit runs show <runId>`, then run
`quasit runs chat <runId> <invocationId>`. It prints the ordered thread as
JSON, including the rejected submission and the corrected answer. A missing
conversation returns exit code 1.

The flag enables [full conversation capture](../core/README.md#capture-an-inference-conversation)
for this run. It includes the actual user message even when the invocation's
input view hides it. Previously recorded runs cannot recover omitted messages.
