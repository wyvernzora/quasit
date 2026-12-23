# Prepared JavaScript sandbox

`runSandbox` runs one self-contained ESM source string. Its default export receives a JSON value and a
frozen context with the supplied tool aliases. Supply tools as a plain record of nonblank names and
functions. Each tool receives one JSON object and an abort signal. The entry point and each successful
tool must return JSON directly or via a promise. Use `null` for an empty result. Returning `undefined`
from a tool fails the invocation with `bridge`. The host owns authorization, schema validation and
concurrency limits across invocations.

```js
import { runSandbox } from '@quasit/driver-typescript';

const result = await runSandbox({
  source: `
    export default async (input, { tools }) => {
      const values = await Promise.all(input.ids.map(id => tools.read({ id })));
      return { values };
    }`,
  input: { ids: [1, 2] },
  tools: {
    read: ({ id }, signal) => {
      signal.throwIfAborted();
      return { id };
    },
  },
  limits: { cpuMs: 1000, timeoutMs: 5000, memoryBytes: 16 * 1024 * 1024 },
});
```

## TypeScript tasks

Register `createTypeScriptDriver()` under `typescript` in the [engine](../core).
Pass `typescriptTask` to the [filesystem catalog](../catalog), which reads `task.yaml` and
uses it to prepare `task.ts` on the host.
For an in-memory catalog, supply the same version 1 artifact with a payload of
`{ source: "export default input => input" }`. The source must already be JavaScript.

```ts
import { filesystemCatalog } from '@quasit/catalog';
import { createEngine } from '@quasit/core';
import { createTypeScriptDriver, typescriptTask } from '@quasit/driver-typescript';

const engine = createEngine({
  tasks: filesystemCatalog({ typescript: typescriptTask }),
  drivers: { typescript: createTypeScriptDriver({ timeoutMs: 3000 }) },
});
try {
  // A task with no tool requests needs no policy.
  const { output } = await engine.invoke('echo', { id: 42 });
  console.log(output);
} finally {
  await engine.close();
}
```

Each execution runs once in a fresh worker. The guest receives the input and
`{ tools }` with only approved local aliases. The engine validates input, output,
tool arguments and replies against explicit JSON Schemas. TypeScript annotations
do not affect validation. Only the engine sees the actual targets.

### Failed calls

A failed call rejects in the task with an `Error` whose message is `Tool failed` and
whose `code` is the engine's failure code for that call, one of the `codes` that
`@quasit/core` exports, such as `timeout`, `invalid`, `tool` or `limit`. No text
from the callee or the tool reaches the guest. The task can catch the rejection with
`try`/`catch`, `.catch()` or `Promise.allSettled()` and carry on.

```ts
export default async function route(input: Input, { tools }: Context) {
  try {
    return await tools.classify(input);
  } catch (error) {
    if ((error as { code?: string }).code === 'timeout') return { queue: 'triage' };
    throw error;
  }
}
```

A failure the task lets escape, uncaught, rethrown or through `Promise.all()`, fails
the task with that call's code. The code comes from the host's own record of the call,
so a copy of the error, or any other value with a `code`, fails as `internal` like any
other uncaught exception, including calling an absent alias. A promise carrying a failed
call's rejection that nobody handles, such as a call whose `await` was forgotten, also
fails the task with that call's code. Each promise counts on its own, so after
`p.then(x => x)` and `p.catch(() => {})` the task still fails, because the promise from
`.then` rejects unhandled. If several are unhandled, the call that failed first wins.
The sandbox looks only after it has run every job the guest queued, so a handler that
such work attaches even after the task returned counts, as in Node, which looks once its
microtask queue has drained. Invalid bridge data or a non-object result becomes
`invalid`.

The task cannot catch its own end. When its own deadline passes, its run is cancelled
or it exhausts a budget it is charged against, such as `maxBytes`, the sandbox stops
before the failure can reach the guest, and the task fails with it.

A caught failure does not mean the call had no effect. A call that writes, for example
one that timed out, may have taken effect anyway, so its outcome is unknown. Check
before you retry it.

The adapter uses the shorter of the sandbox timeout and the invocation's remaining
time. A zero deadline returns `timeout` immediately. CPU exhaustion and the sandbox's
message caps return `limit` even with a larger engine budget. The adapter sets the sandbox's
`maxCalls` one above the invocation's remaining `maxToolCalls` when it starts, so the engine's
budget is the one that applies: a task can make at most that starting allowance plus one calls, and
each call the engine refuses rejects in the task, which can catch it. Because the allowance is fixed
when the task starts while other invocations in the run keep spending the shared budget, the engine
can refuse several of a task's calls before the sandbox stops one with `limit`. It sets
`maxToolBytes` one message, 1 MiB, above the invocation's remaining `maxBytes`, which the engine
charges for every argument and reply it admits, so the engine decides how the first argument that
crosses the budget fails. The sandbox stops only arguments after that.

The [engine](../core#run-budgets-and-cancellation) counts each input and output
once against the shared UTF-8 JSON byte budget. It checks depth and calls at dispatch.
A call past the invocation's `maxConcurrency` waits for a slot, so `Promise.all()` over a
long list runs at most that many at once. Exhausted depth, call and byte budgets return
`limit`. A call refused for depth or call count rejects in the task, which can catch it.

Cancellation releases the waiting caller promptly. The sandbox stops its worker and
discards late replies. The engine drains dispatched calls before disposal, so a host
operation that ignores cancellation can delay shutdown. Use `onUncertainEffect` to
identify an interrupted host operation and reconcile it before retrying.

### Dates

A task gets the standard `Date`, in UTC, with one difference: the current time is frozen.
`Date.now()`, `new Date()` and `Date()` all give the instant at which the driver started this
invocation, however long it runs and however many calls it awaits. A child task has its own
instant, taken when it starts. Parsing, formatting, getters, setters and arithmetic work as usual.
The sandbox has no other clock. That is not a barrier against timing: a task can learn a later
time from what a call returns, and a child task's `Date.now()` is the host's time when that child
started.

```ts
const day = 24 * 60 * 60 * 1000;

export default function plan(input: { lastChecked?: string }) {
  const last = input.lastChecked === undefined ? NaN : Date.parse(input.lastChecked);
  if (Date.now() - last < day) return { skip: true };
  return { skip: false, due: new Date(Date.now() + 45 * day).toISOString() };
}
```

## Task format

`typescriptTask` reads `task.ts` beside the manifest and adds no manifest keys. For the
[`support/route-ticket` manifest](../catalog/README.md#manifest), place a single, self-contained
`task.ts` beside it.

```ts
interface Input {
  message: string;
}
interface Context {
  tools: { classify(input: Input): Promise<{ queue: string }> };
}

export default async function route(input: Input, { tools }: Context) {
  return tools.classify(input);
}
```

`typescriptTask` prepares a version 1 payload of `{ source: string }`. The TypeScript
compiler strips types and emits ES2022 JavaScript as an ES module. The loader checks module
syntax and expects a default function or arrow, optionally declared locally first.

The rule for imports is that a statement the compiler erases entirely loads, and anything that
survives transpilation is refused with `task.ts must be self-contained`. So declarations that
begin with `import type` or `export type … from`, including `import type * as` and the wildcard
`export type * from`, and type-position `import("…").T` references load, such as
`import type { Input, Output, Context } from "./types.js"`. Every other import or re-export is refused, including
a dynamic `import()`, `import … = require()` with or without `type`, a bare `import "…"`, and an
inline `type` modifier such as `import { type T } from`, which `verbatimModuleSyntax` compiles to
`import {} from "…"`, a module reference that survives. Preparation performs no semantic type checking, JSDoc
extraction, schema generation or drift detection. Handwritten interfaces are independent of
the schemas.

## Boundary and backend choice

Both [quickjs-emscripten](https://github.com/justjake/quickjs-emscripten) and
[quickjs-wasi](https://github.com/vercel-labs/quickjs-wasi) support ESM, promises, memory limits
and execution interrupts. We chose the standalone `quickjs-wasi` version already locked for Pi Code
Mode. It ships the WASM binary directly and runs without Pi's script prelude, tool protocol or
compiler. Each invocation creates a Node worker with an empty environment and a fresh QuickJS VM.
The worker loads the packaged WASM. Only guest code runs inside QuickJS.

The guest has no module loader, Node globals, environment, filesystem, process creation, network,
credentials or console. Dynamic code stays in QuickJS. The bootstrap removes `Math.random`,
`Promise.race`, `Promise.any` and `Proxy`. `performance` and weak references are disabled. `Date` is
the standard object, but its clock is frozen, as [Dates](#dates) describes. Code can implement its
own algorithms with the remaining primitives. This environment makes no replay or deterministic
scheduling guarantee.

Tool closures capture a private callback and a fixed slot. Each call gets its own reply ID.
Only JSON text crosses the data boundary. The encoder rejects non-finite numbers, accessors, sparse
arrays and other non-JSON data. It captures built-ins before evaluating the module.

Guest code can catch an encoding error before a call leaves the guest. It can also catch a tool's
rejection, which carries only the generic message `Tool failed` and a `code` to keep host details
private: the code of a `QuasitError` the tool threw, otherwise `tool`. If the entry point rejects
with such a rejection, or returns while one is unhandled, `runSandbox` rejects with the error the
tool threw. If it rejects with anything else, the invocation fails with `execution`. A non-object
JSON argument or an invalid tool reply ends the invocation with `bridge`. Exceeding `maxCalls`
returns `limit`. So does exceeding the JSON depth or a byte cap, even when a task allows a larger
budget. The guest cannot catch these failures.

## Bounds and disposal

The example shows the default limits. These three must be positive integers when specified.

- `cpuMs` bounds active worker time during guest execution. After loading WASM, initializing QuickJS
  and preparing the tool context and input, the worker signals readiness. The parent records the
  worker's cumulative event-loop active time and then authorizes guest evaluation. The budget covers
  module compilation, top-level code, the entry point, promise jobs and worker-side bridge processing.
  It excludes startup and idle waits for tools. Active time can include scheduling delays. The parent
  checks messages and samples at intervals of up to 10 ms under normal scheduling.
- `timeoutMs` measures elapsed time from entry, including startup and tool waits. Host event-loop
  stalls can delay enforcement of both time limits. Run nonblocking, cancellation-aware tools.
- `memoryBytes` limits QuickJS allocations, with a maximum setting of 256 MiB. WASM overhead, Node
  and host tools use additional memory. Worker V8 old space has a separate 64 MiB setting. A worker
  shares the host process and provides no OS-level memory quota or protection against engine bugs.
- Source, aliases and individual JSON messages each have a 1 MiB UTF-8 limit. JSON depth is bounded
  at 64.

`maxCalls` bounds the tool calls one invocation can make. The worker refuses the call past it before
it leaves the guest and the invocation fails with `limit`. Unset allows any number of calls, and zero
refuses every call. `maxToolBytes` bounds the total UTF-8 bytes of the tool arguments one invocation
sends, 4 MiB by default, and separately the total of the replies it receives. Replies the guest has
not read yet wait in the worker's queue, in the host process and outside the QuickJS heap, so a
guest that keeps its worker busy while fast tools answer could otherwise pile up replies far past
its memory limit. Both must be nonnegative integers when specified.

Pass an `AbortSignal` as `signal` to cancel. The parent aborts the tool signal, drops late replies and
awaits `worker.terminate()` before returning or rejecting. Termination stops the entire worker even
when the guest is spinning in synchronous code or draining an endless queue of promise jobs. Host
work that ignores its signal may continue outside the sandbox.
A completed write cannot be rolled back by terminating the guest. Handle `SandboxError.code` values
`invalid`, `bridge`, `limit`, `execution`, `cpu`, `timeout` and `cancelled`. Guest exceptions and allocation
failures both surface as `execution`.

## Measurements

Five sequential runs per case on arm64 macOS, Node 24.15.0, quickjs-wasi 3.6.2. Durations are
wall time from invocation through worker exit, including startup. These observations are local
samples. The [limit tests](test/limits.test.ts) check outcomes and recovery without depending on
these timings.

| Case                                              | Observed                                            |
| ------------------------------------------------- | --------------------------------------------------- |
| Return input with 20 ms active limit              | 27–32 ms                                            |
| Tight loop with 50 ms active limit                | CPU limit in 75–78 ms                               |
| Endless `await null` loop with 50 ms active limit | CPU limit in 76–79 ms                               |
| Allocate a 4 MiB ArrayBuffer with a 1 MiB heap    | Failed in 26–27 ms, succeeded with the default heap |
| Pending tool with 250 ms deadline                 | Timeout in 252–261 ms                               |
| Host cancels on first tool call while guest loops | Cancelled in 27–28 ms                               |

[Isolation tests](test/isolation.test.ts) overlap invocations at a shared barrier and verify distinct
globals, prototypes and callbacks, then start another clean invocation. [Bridge tests](test/bridge.test.ts)
exercise independent JSON copies, identical calls completing out of order and malformed values.

The [disposal test](test/disposal.test.ts) uses a separate Node process to track creation and
destruction of worker resources with `async_hooks`. It checks for zero remaining workers after
success, an exception, an allocation failure, cancellation and each time limit.
