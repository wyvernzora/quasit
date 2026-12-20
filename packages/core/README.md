# @quasit/core

Use `createEngine` with a catalog and one runtime instance per registered kind.
The host chooses the root cell and authorizes access to that entry point. Each run
pins a catalog snapshot before resolving nested cells and host operations.

## Tool grants

A manifest requests a local alias and target for each tool. For example, a
classifier might request `{ alias: "lookup", target: "policy/read" }`. The host
can supply an implementation and limit access to that caller.

```ts
const engine = createEngine({
  cells,
  runtimes,
  tools: [policyReader],
  policy(caller, binding, target) {
    return (
      caller.manifest.name === 'classifier' &&
      binding.alias === 'lookup' &&
      target.kind === 'host' &&
      target.contract.name === 'policy/read'
    );
  },
});

try {
  const { output } = await engine.invoke('classifier', input);
  return output;
} finally {
  await engine.close();
}
```

The policy runs once per declared binding in the reachable graph before any
execution opens. It must synchronously return `true` to grant access. Omit it
to deny all tool requests. Each child receives its own grants. A runtime sees
local contracts and calls `invocation.call(alias, input)`. The host operation
receives only validated arguments and a cancellation signal. Keep credentials
in the callback and enforce resource restrictions there.

Each target name must identify exactly one host operation or catalog cell.
The optional `revision` pins a cell. The optional `expected` input and output
schemas must match the target structurally, including array order. Cycles,
missing targets and incompatible bindings fail before the root starts.

Closing the engine stops admission and waits for outstanding work before closing
its owned runtimes. Pass an abort signal to `invoke` to cancel a run. Runtimes
and callbacks must honor cancellation or they can delay cleanup indefinitely.

## Run budgets and cancellation

Set `limits` on `createEngine` to choose ceilings for each root invocation.
A manifest can lower them for its entire subtree. Each read of
`invocation.limits` returns a snapshot of remaining capacity.

| Limit              |   Default | Accounting                                                       |
| ------------------ | --------: | ---------------------------------------------------------------- |
| `timeoutMs`        | 1,800,000 | Elapsed time from admission, including preparation               |
| `maxDepth`         |        16 | Tool edges from the root, including host operations              |
| `maxConcurrency`   |         8 | Active calls below the root, including nested calls and cleanup  |
| `maxToolCalls`     |       128 | Cell and host calls admitted for dispatch                        |
| `maxModelRequests` |        64 | Provider attempts, including retries and summaries               |
| `maxTokens`        | 1,000,000 | Reported usage per attempt                                       |
| `maxBytes`         | 1,048,576 | Compact UTF-8 JSON for each input and output, plus progress text |

All limits are nonnegative safe integers. Calls reserve capacity synchronously.
A saturated call fails with `busy` so a parent never waits for its own slot.
Adapters must reserve each provider attempt with `invocation.reserveModelRequest?.()`
and emit usage deltas as they arrive. Usage is retrospective. Concurrent attempts
can exceed a token allowance before the provider reports it. The supervisor charges
the larger of the reported total and the known category sum. Overlapping
breakdowns count once, even if the harness supplies zero for a missing total.

Pass `{ cancel: true }` to `engine.close` to cancel admitted runs, including
pending opens. Cancellation rejects the waiting caller promptly. The engine
still drains outstanding work and disposes late opens before closing runtimes.
A validated result survives cancellation during cleanup. If cancellation races
a host operation, `invoke` calls `onUncertainEffect` with its alias and target.
Reconcile the operation with the host before retrying. The supervisor never
automatically repeats a write.
