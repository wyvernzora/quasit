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
`typescriptTask` prepares the source of a task on the host. Its artifact has version 1 and a payload of
`{ source }`, which is JavaScript.

```ts
import { createEngine, inMemoryCatalog } from '@quasit/core';
import { createTypeScriptDriver, typescriptTask } from '@quasit/driver-typescript';

const object = { type: 'object' };
const manifest = {
  name: 'echo',
  description: 'Echo',
  driver: 'typescript',
  input: object,
  output: object,
};
const artifact = typescriptTask.prepare({})('export default (input: object) => input');
const engine = createEngine({
  tasks: inMemoryCatalog([{ revision: '1', manifest, artifact }]),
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
`@quasit/core` exports, such as `timeout`, `invalid`, `tool`, `lease_lost` or `limit`. No text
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
identify an interrupted host operation and reconcile it before retrying. A run that
[`evaluateRun`](../core/README.md#evaluating-a-run-against-a-journal) evaluates has no
`onUncertainEffect`, and its record does not tell such an operation from one that never began.

### Dates

A task gets the standard `Date`, in UTC, with one difference: the current time is frozen.
`Date.now()`, `new Date()` and `Date()` all give the instant at which the driver started this
invocation, or the one it was given in `Invocation.startedAt`, however long it runs and however many
calls it awaits. A child task has its own instant, taken when it starts unless one was given. Parsing,
formatting, getters, setters and arithmetic work as usual.
The sandbox has no other clock. That is not a barrier against timing: a task can learn a later
time from what a call returns.

```ts
const day = 24 * 60 * 60 * 1000;

export default function plan(input: { lastChecked?: string }) {
  const last = input.lastChecked === undefined ? NaN : Date.parse(input.lastChecked);
  if (Date.now() - last < day) return { skip: true };
  return { skip: false, due: new Date(Date.now() + 45 * day).toISOString() };
}
```

## Task format

The source of a task is one self-contained TypeScript module, which messages call `task.ts`. It takes no options.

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

## Generated types

The types a task's author would otherwise write by hand follow from its manifest and from what each of
its bindings reaches, so `checkTasks(tasks, signal, limits?)` writes them and type-checks each
`task.ts` against them. The check of saved tasks calls it; a task never sees it. Each entry of `tasks`
is `{ source, input, output, tools }`: the text of `task.ts`, the manifest's schemas and, for each
binding in manifest order, `{ alias, description, input?, output?, pinned? }` with the target's
contract as the caller sees it, its input without the pinned properties as the engine narrows it,
and the names of those properties. A binding without schemas, such as one whose connection could
not be asked, is typed as `unknown` in and out.

The declarations are a module of named type exports only, whose first line is
`// Generated from the schemas of this task and of its tools. Do not edit: it is rewritten.`, so a tool can tell a
generated file from a handwritten one. `Input` and `Output` come from the manifest's schemas, and
`Context` says exactly what the task receives as its second argument: a frozen object with `tools`,
one read-only function property per binding, named by its quoted alias so that even `new` is a
member, that takes the target's input and returns a promise of its output. The input type refuses a pinned property, as the engine refuses a call that sends one
again, even when the target's input admits other properties. The target's description is the property's doc comment. A task imports them with a
statement the loader erases, from its own `./types.js` only: the loader also accepts an import of
another task's `types.js`, but the check fails it, because each task is checked on its own.

```ts
import type { Input, Output, Context } from './types.js';

export default async function route(input: Input, { tools }: Context): Promise<Output> {
  return tools.classify({ message: input.message });
}
```

[json-schema-to-typescript](https://github.com/bcherny/json-schema-to-typescript) converts the
schemas, all of one task's in one document so that every type name is unique. Schemas are a third
party's text, so nothing in one is resolved outside it: references to a file or a URL are not
followed, the converter's output is discarded, and before conversion every `title`, `$id`, default
and example and every keyword that begins with `x-` is dropped, so names come only from aliases and
definitions. Text can appear only as a
property name or a literal, both quoted, or in a comment, where `*/` is written `*\/`. The result
must parse as exported interfaces and type aliases of data alone, with no import, `typeof` or
computed name. A tool whose schemas cannot be converted, or whose types would take more than
262,144 characters, is typed as `unknown` and its alias is returned in `untyped`; the rest of the
task stays typed.

Every named type is written as a type alias, `export type Input = { … };`, never as an interface,
because an object type alias has an implicit index signature: a task can forward a value of a
closed type, such as its input or a tool's output, to a tool whose input is an open object. A
closed object with no properties is `{ [k: string]: never }`, which admits only an empty object;
the converter's `{}` would admit any value but null and undefined. A schema that has at least one
of `description`, `deprecated`, `readOnly`, `writeOnly`, `$anchor`, `$dynamicAnchor`, `$defs` and
`definitions` and no other keyword but those dropped admits any JSON value and is `unknown`, where
the converter would write an open object. Two cases that admit more than objects still become
one: a definition under `$defs` or `definitions` reached through a `$ref` with no other keyword,
since a definition is left as it is because the converter would carry `unknown` over the keywords
of every schema that refers to it, and a schema whose only keywords are `format`, `contentMediaType`,
`contentEncoding` or a bound such as `minLength`. A 2020-12 tuple, `prefixItems` with `items`, is
converted as draft 2019-09 writes it, so `[string, number]` stays a tuple. A tuple that says
nothing of further elements, `prefixItems` without `items` or a list of `items` without
`additionalItems`, admits any of them, typed `unknown`: `[string, number, ...unknown[]]`. A tuple's elements at
and past its `minItems`, 0 when it has none, are optional: without `minItems` that tuple is
`[] | [string] | [string, number, ...unknown[]]`. A tuple closed to more elements whose `minItems` is past its
length admits nothing, and its type is the tuple of its listed elements, all required. Other array length bounds, `minItems` of an array that lists no
elements and every `maxItems`, are not reflected in the types: such an array is a plain array,
because the converter would write one tuple element per item.

Every `task.ts` is checked twice in one program, with `strict` on and the ES2022 library the
transpile target names, without the DOM, Node or any package, whatever a task's triple-slash
directives ask for: as itself, beside its declarations as `./types.js`, and through its default
export against `(input: Input, context: Context) => Output | Promise<Output>`, so a task that writes
its own types is still held to the contracts. The library still declares the few built-ins the
[sandbox removes](#boundary-and-backend-choice). Only the given texts and TypeScript's own library
files are read. Each problem is `{ file, line, column, code, message }` with `file` `task.ts` or
`types.d.ts`, a position from 1 in characters, where a tab is one column and a byte order mark none, `code` `TS<number>` and TypeScript's own message; a problem of the
default export's contract is placed at the default export.

An entry with `isolated: true` is checked as if there were no other: neither sees what the other
declares with `declare global`, or can name its files, whichever tasks are checked with it. Each has
a program of its own, one after the other in the one thread, so only one has to fit in memory at a
time. A problem that TypeScript finds in none of the given files is then a problem of the entry too,
in `types.d.ts` at its start.

The same program then reads, from what the code means rather than how it is spelled, where each
task names its tools: its answer's `references` holds every such place in `task.ts` as
`{ alias, line, column }`, in order, positioned as a problem is. An expression is known by its
type, the type of `Context["tools"]` in that task's own declarations, so an alias such as
`const t = tools` and a helper's parameter typed `Context["tools"]` are followed, and two tasks
with the same bindings never share one. Such an expression names a tool as the object of a property access,
`tools.list` or `t?.list`, as the object of an element access by a string literal or a template
without substitutions, `tools["route-ticket"]`, and as the source of a destructuring by literal
names, `const { list, "route-ticket": route } = tools`, one reference per name, also in a
parameter such as `{ tools: { list } }: Context`. A task whose declarations could not be generated
is not type-checked and has none; one with syntax or type errors still has every reference its
tree allows. A type alone, such as `ReturnType<Context["tools"]["show"]>` or `typeof tools`,
names nothing.

That reading is only truthful if no use of `tools` hides which tool is meant, so the check refuses
every other use. Tools are used by name: an expression of the tools type may also be the initializer
of a variable, or the argument of a function of this file, whose type is exactly the tools type,
which the reading then follows, and it may be wrapped in parentheses, in a non-null `!`, or in an
`as` or `satisfies` of that same type. A function counts only when the call can reach no other: a
function declaration with exactly one body, a `const` that holds a function, or a function called
where it is written, so neither an overload nor a method, which a subclass or an assignment could
replace with one whose parameter is typed `any`; and no spread may come before the argument. The
context is held to the same rule: it may be used as `context.tools` or `context["tools"]`,
destructured by literal names, or held or passed exactly as `Context`. A task's default export must
be one function written in `task.ts`, the one the reading follows: read through parentheses, `as`,
`satisfies` and a non-null `!`, it is a function or arrow expression, or the name of a function
declaration with exactly one body or of a `const` whose initializer is read the same way. A
function declaration is a binding an assignment could replace, so an assignment to one of this
file is refused at its target, whatever wraps it: with `=` or a compound operator, `++` or `--`,
as a place in a destructuring assignment, or as the head of `for … of` or `for … in`. A call's
result, a property or element access, a class, a `let` or an import is refused at the default
export. That function's own second parameter, for an overloaded function its implementation's,
and the second parameter of every call signature of the export's type must each be, when there is
one, exactly `Context` as TypeScript types it, so a parameter typed by its context, as in
`const run: (input: Input, context: Context) => Promise<Output> = async (input, context) => …`,
passes. Otherwise nothing in its body carries the tools type; a rest parameter in either of its
first two places is refused too.

```ts
export default async (input: Input, context: Context): Promise<Output> => {
  const { tools } = context; // allowed: the context destructured
  const t = tools; // allowed: a variable of the same type
  await review(input, t); // allowed: a parameter `Context["tools"]` of this file
  await t['route-ticket'](input); // a reference to route-ticket
  Object.keys(tools); // refused: an argument of the library
  const name = 'list' as 'list' | 'show';
  await tools[name]({}); // refused: an element access by a value
  const copy = { ...tools }; // refused: a spread
  return {};
};

async function review(input: Input, tools: Context['tools']) {
  return tools.list(input); // a reference to list
}
```

Everything else is refused, one problem per offending expression at its position in `task.ts`,
with the code `untraceable` and a message that says what is allowed: an element access by any
other argument, a union of literals and `keyof` included; a rest element or a computed name in a
destructuring; a spread; a place in an object or array literal; a `return`; a cast or `satisfies`
to another type; an argument to anything else, as in `Object.keys(tools)`,
`JSON.stringify(context)` or a generic `<T>(x: T)`; a variable of another type; and a member
every object has, as in `tools.valueOf()`. A refused default export is placed at the default
export. A name TypeScript itself refuses, such as a misspelled tool, is left to TypeScript's own
problem. A task with no binding has nothing to hide and nothing is refused in it. `arguments` and
`eval`, which see the context through the scope rather than by its type, are refused wherever they
are used as a value; an `eval` reached without naming it as a value, as `globalThis.eval`, or
`new Function` runs in the global scope and cannot see the context, so it is left alone. The rule does not attempt other code
that erases types on purpose; the grants are enforced at run time whatever the code does, and the
rule only keeps the reading truthful for ordinarily written code.

Generation and type-checking run in a fresh worker thread for each call, so they never hold up the
caller's event loop or a run in flight. The worker is terminated when `limits.timeoutMs` passes,
60,000 by default, rejecting with `timeout`, when its V8 heap for long-lived objects exceeds
`limits.memoryMb`, 512 by default, rejecting with `limit`, and when `signal` aborts, rejecting with
`cancelled`. The promise settles only once the worker has exited. Nothing the check is given runs.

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
Once the entry point has run as far as it can, and again after each reply, the worker reports that the
guest waits, unless the entry point has settled. The report follows every call made before it and
reaches the `drained` option, which a task's run connects to
[`Invocation.drained`](../core/README.md#evaluating-a-run-against-a-journal). A served run has none
and ignores the report.
Only JSON text crosses the data boundary. The encoder rejects non-finite numbers, accessors, sparse
arrays and other non-JSON data. It captures built-ins before evaluating the module. A negative zero is
written as `-0`, so it keeps its sign both ways.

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
samples. The [limit tests](test/sandbox/limits.test.ts) check outcomes and recovery without depending on
these timings.

| Case                                              | Observed                                            |
| ------------------------------------------------- | --------------------------------------------------- |
| Return input with 20 ms active limit              | 27–32 ms                                            |
| Tight loop with 50 ms active limit                | CPU limit in 75–78 ms                               |
| Endless `await null` loop with 50 ms active limit | CPU limit in 76–79 ms                               |
| Allocate a 4 MiB ArrayBuffer with a 1 MiB heap    | Failed in 26–27 ms, succeeded with the default heap |
| Pending tool with 250 ms deadline                 | Timeout in 252–261 ms                               |
| Host cancels on first tool call while guest loops | Cancelled in 27–28 ms                               |

[Isolation tests](test/sandbox/isolation.test.ts) overlap invocations at a shared barrier and verify distinct
globals, prototypes and callbacks, then start another clean invocation. [Bridge tests](test/sandbox/bridge.test.ts)
exercise independent JSON copies, identical calls completing out of order and malformed values.

The [disposal test](test/sandbox/disposal.test.ts) uses a separate Node process to track creation and
destruction of worker resources with `async_hooks`. It checks for zero remaining workers after
success, an exception, an allocation failure, cancellation and each time limit.
