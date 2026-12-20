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

## Embed the inspection commands

Use `runsCommand` in a host that already has a [RunReader](../core/README.md#inspect-a-run).
The host selects a reader for the current principal and supplies the arguments
after the executable name. These handlers don't open a catalog, start a runtime,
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
