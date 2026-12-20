# @quasit/cli

Use `runsCommand` in a host that already has a [RunReader](../core/README.md#inspect-a-run).
The host selects a reader for the current principal and supplies the arguments
after the executable name. These handlers don't open a catalog, start a runtime,
load credentials or choose a storage location. The standalone executable and
default filesystem reader are deferred to [#50](https://github.com/wyvernzora/quasit/issues/50).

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
- `show` prints a JSON tree in dispatch order with invocation IDs, revisions,
  timing, retries, outcomes and token usage. No payloads appear in this view.
- `inspect` prints one invocation as JSON, including captured input and output
  or a failure code. Identical calls have separate IDs. Output may contain
  sensitive data. Check `redactedPaths` before interpreting a null value.

The optional third argument accepts `{ log, error }` and defaults to `console`.
The handler returns 0 on successful inspection, including inspection of a
failed run, 1 for missing records or unavailable history, and 2 for invalid
arguments. Denied records look absent. An interrupted run can include
successful children. An unfinished call has no recorded outcome.
