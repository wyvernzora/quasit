# @quasit/history

`filesystemRunStore(workspace = process.cwd())` returns a [RunStore](../core/src/run-store.ts).
It resolves the workspace when constructed and creates `history/` on the first write.
The host can use any task catalog, including an in-memory one.

```ts
import { createEngine, runReader } from '@quasit/core';
import { filesystemRunStore } from '@quasit/history';

const store = filesystemRunStore(workspace);
const engine = createEngine({ tasks, drivers, history: { store, canRead } });
try {
  const { runId } = await engine.invoke('support/route-ticket', input);
  console.log(await engine.runs.read(runId));
} finally {
  await engine.close();
}

// A later process needs only the workspace and its own read policy.
const reader = runReader(filesystemRunStore(workspace), canRead);
for await (const summary of reader.list()) console.log(summary);
```

The store is privileged. Give inspectors a [policy-scoped reader](../core/README.md#run-history).
The engine applies the capture policy before writing. The adapter records the events it
receives verbatim, so protect captured data and keep credentials outside the workspace.

## Files and recovery

Each root invocation reserves `history/<runId>/` exclusively. IDs contain 1 to 255 ASCII
letters, digits, underscores or hyphens. Invalid IDs look absent to readers without accessing
the filesystem. Listing skips directories with invalid names. Writes reject invalid IDs.
Readers still report errors for symlinks or corrupt records encountered under valid IDs.

A version 1 `run.json` contains `version`, `runId`, `task` and `startedAt`.
The store publishes it by renaming a temporary file after creating `trace.jsonl`. A crash
before publication can leave a reserved directory that readers skip and writers cannot reuse.

The trace contains one UTF-8 JSON event per line, in submission order, including nested calls.
A newline commits the record. The final `ended` event supplies the outcome and seals the run.
`list()` reads headers and the last complete records. `read(id)` returns all complete events
and sets `incompleteTail: true` if any bytes follow the last newline. Readers validate each
decoded event and reject malformed complete records, including invalid outcomes.
`interruptUnfinished()` marks a run without an outcome by creating an empty `interrupted`
file in its directory, exclusively and without following links. It never rewrites the trace.
Inspection never changes the files, loads task source or replays work.
There is no database, automatic rotation or retention limit. Monitor available disk space.

## Operating assumptions

Use a trusted local workspace on a filesystem with exclusive directory creation, atomic
rename and no-follow file opens. The adapter rejects symlinks under the workspace along
history paths and requires regular files with a single link. Keep other processes from
changing the directory tree during access. File writes are awaited without a power-loss
durability guarantee.

Use one store instance for active runs. It serializes appends per run and reports an open
run as `running`. Only its creator can append. The store rejects invalid headers before
reserving an ID and validates serialized events before queuing them. Rejected input leaves
the writer usable. A filesystem write failure stops the queue. A fresh
instance treats every run without a complete terminal event as `interrupted`, even if
another process is still writing. The marker of `interruptUnfinished()` only stops a run from
being reported again. Readers do not consult it, and a writer held by another instance keeps
appending. The call seals runs by dropping this instance's writers for them and returns each
run at most once, the first time it is marked. A crash or error after marking loses that
run's report. If a run cannot be loaded, the call rejects and marks nothing. Call it only
when no other process or store instance holds a writer for an unfinished run. There is no
cross-process liveness check or resume.
Reconcile possible external effects before retrying an interrupted operation.
