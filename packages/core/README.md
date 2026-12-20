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
