# Quasit design

> You summon a quasit to do your dirty work. You don't trust the quasit
> not to eat your face.

**Design draft.** Quasit is a single-host automation system in the
shape of n8n, with code in place of the canvas. An automation is a setting
that starts a task. A node is anything with a name, a description and input
and output schemas.

The [engine](#1-engine), both [drivers](#2-drivers), HTTP and MCP
[connections](#3-connections), the server with its HTTP API and web page,
[saved tasks](#4-saved-tasks-and-versions) with a draft, reviews and
rollbacks, [triggers](#5-triggers), and Postgres
[stores](#6-operational-state) exist today. OpenAPI connections are a
proposal. Verify implementation status in the source.

The previous [wire implementation](https://github.com/wyvernzora/quasit/tree/archive/wire-v1)
includes the standalone worker, client SDK, protocol and n8n integration.
Remote execution, worker pools and gateways are [out of scope](#out-of-scope).

## Goal

Replace an n8n instance that one person operates. Remove two of its costs.

- A new node needs a packaged custom extension. Define nodes in code instead.
- Data moves between nodes through expressions and templates. Write
  ordinary code instead.

Keep two of its strengths.

- Automations start on a schedule or from a trigger.
- Every run leaves a trace of what each step received and returned.

Giving up the graph also gives up drag and drop. The editing surface is code.

| n8n | Quasit | Status |
| --- | --- | --- |
| Workflow | TypeScript task that calls other tasks, started by an [automation](#automations) the server keeps | Built |
| Node, custom node | Task, or a tool published by a [connection](#3-connections) | Tasks built |
| Expressions, item linking | Plain TypeScript | Built |
| AI Agent with an output parser | Inference task with granted tools and an output schema | Built |
| Execute Workflow | Call the other task | Built |
| Execution history | [Run trace](#execution-trace), including model turns | Built |
| Credential, MCP Client Tool | [Connection](#3-connections) owned by the host | Built |
| Trigger nodes | [Trigger sources](#5-triggers) that an automation names | Built |
| Active switch | An automation's `enabled` setting | Built |
| Error workflow | [Failure task](#failures) that the settings name | Built |
| Data tables | [Key-value store](#key-value-store) first | Key-value store built |
| Pin data | [Pinned and mocked calls](#trying-an-automation) in a test run | Built |
| Canvas editor | [Web page](#7-web-page) over the server's operations | Built |
| Draft and published versions | The one draft the server keeps and what is [live](#4-saved-tasks-and-versions) | Built |

## Concepts

| Concept | What it represents |
| --- | --- |
| Task | An operation with a contract. Its implementation is TypeScript or an inference prompt |
| Tool | Anything callable through a contract. A task is one example |
| Contract | A name, a description, an input schema and an output schema |
| Connection | A host-owned link to an external system that publishes tools |
| Driver | What runs a tool: `typescript`, `inference`, `http`, `mcp` or the host itself |
| Automation | What starts a task on its own: the task, one trigger, fixed input and whether it is enabled |
| Trigger source | A tool that returns the items an automation should process |
| Invocation | One call of a particular revision of a tool |
| Run | One root invocation and the tree of calls it makes, including attempts, outcomes and usage |
| Session | Disposable driver state for an invocation, such as a conversation |
| Workspace | The saved tasks of one installation: its draft, what is live and all earlier versions |
| Setting | An automation, a connection or a rule for every run. It is no part of a task |

## Architecture

```text
  saved tasks ---------------------+
                                   |
                                   v
  trigger sources ------------> engine ------> run trace, key-value store
  web page                         |
                  +----------------+----------------+
                  |                |                |
           TypeScript driver   inference driver   connections
           isolated JS context local Pi session   HTTP, MCP
                  |                |                |
                  +--------- engine call -----------+
```

One host holds the engine: the Quasit server. It supplies the tasks,
connections, trigger sources, database stores and the web API. It admits
concurrent runs and drains on shutdown. A program that needs Quasit calls
the server.

The server starts a run from outside its process through an HTTP API on
loopback, or behind a proxy that lets people in, and reads its trace back.

**The server stays up.** The server is a web tool, and its API
and page are where a mistake is repaired, so a mistake must not take
them away. Start-up fails only for what they could not repair: a wrong
option or variable, a database or a port that cannot be opened, or live
settings that are damaged.
Everything else that is stored can be wrong without stopping it. What cannot
be used is left out and reported where it is edited and in the log, the
rest runs, and the part left out is used again once it is right. A
change that would break something that works is refused when it is made,
which costs no availability.

The **host** supplies artifacts, bindings and policy and decides where
events go. The **engine** admits the run, enforces bindings, dispatches
calls and owns cleanup. Tasks start with zero ambient authority.

## 1. Engine

Built in `packages/core`. The [package documentation](../packages/core/README.md)
describes the API.

### Tools and contracts

Everything callable shares one contract.

```ts
interface Contract {
  readonly name: string;
  readonly description: string;
  readonly input: JsonObject;
  readonly output: JsonObject;
}
```

A target name identifies exactly one tool in a flat namespace. The caller
never learns whether the target is a task or a host operation.
Three sources fill the namespace.

- The saved tasks.
- The tools that each [connection](#3-connections) publishes, under the
  connection's own namespace.
- The host's builtins, such as the [lease tools](#leases) and the
  [key-value tools](#key-value-store).

A task requests each tool by a local alias and a target name. The host's
policy decides which requests to grant. Resolve the entire reachable graph
before any execution opens. Cycles, missing targets and incompatible
bindings fail before the root starts.

A binding can pin part of the target's input with `with`. The caller, a
model included, is shown the target without the pinned properties and
sends the rest, and the engine merges the pinned values into every call
through that alias. A call that sends a pinned property fails as
`invalid`, or as `tool` when a test run refuses the call, so a caller cannot override one. The engine checks the values
against the target's input schema while it resolves the graph. A value the
schema rejects, a property it does not declare, or a keyword at its root
whose meaning removing a property could change, such as `anyOf` or `$ref`,
fails the run before the root starts. Pinned input works for tasks,
connection tools and host tools alike. An automation pins a namespace, a
table or a destination this way and leaves the key to the run. Pinned
input is distinct from the versions that a run pins and from
the [pinned calls](#trying-an-automation) of a test run, which answer with a
recorded result.

The engine stays independent of Pi, the TypeScript compiler, any particular
sandbox and the transport. Each driver implements the same small interface
in [`task/driver.ts`](../packages/core/src/task/driver.ts). A host
operation implements `HostTool` in [`invocation/interface.ts`](../packages/core/src/invocation/interface.ts).
A host operation that answered with an error its caller can act on throws
a `ToolError` with a short text, kept to 1,024 characters. The text reaches
only the tool's direct caller and the trace. Task source cannot register
drivers or host operations.

### Calling a task

All caller and callee combinations use the same dispatcher. A TypeScript
caller sees an async function. An inference caller sees a tool name,
description and argument schema. A callee receives validated input regardless
of who called it. Each invocation returns one validated result or a typed
failure, with progress and usage carried separately.

1. Open a run record and validate input before allocating driver capacity.
2. Resolve each call against the active invocation's tool bindings. Derive
   identity from the engine's handle. Never accept an argument that
   selects a caller, session, credential or arbitrary task revision.
3. Authorize the call, charge its budget and validate arguments before
   dispatch. For a task, create an isolated child with its own approved
   grants. For a host operation, call its executor with an abort signal.
4. Validate the return value before exposing it to the parent.
   Record the outcome, release the child's resources and deliver failure
   or cancellation to the waiting caller, which may handle it. A failed
   task gives its caller only its failure code.

Dispose each opened execution on every exit path, including validation
failure. A failed open must release any partially acquired resources.
Do not discard a known outcome or rerun a successful operation because
cleanup failed. Report cleanup failures separately.

### Schema validation

Use two tiers.

| Contract | Validation |
| --- | --- |
| Authored: tasks and structured submissions | The [strict draft-07 subset](../packages/core/src/schema/compile.ts) with object roots, 32 KiB per schema and 12 nested levels |
| Foreign: tools published by an MCP connection | [Full JSON Schema](../packages/core/src/schema/foreign/compile.ts) with object roots, the same size and depth caps and a bound on reference expansion |

Both tiers validate the original value with type coercion, default insertion
and property removal disabled. Never drop a constraint to make a schema
compile. A host tool opts into the foreign tier with `schemaTier: "foreign"`.
Host tools default to the strict subset. Tasks and structured submissions
cannot opt out.

- **Dialects.** Draft-07 is the default. A root `$schema` can select
  2020-12. Any other `$schema`, and `$schema` below the root, fails.
- **References.** A `$ref` must be `#` or a JSON Pointer such as
  `#/$defs/Name` that names a subschema of the same document. It may use
  only ASCII letters, digits, `-._~!$&'()*+,;=:@/` and percent-encoded
  octets, which every URI resolver reads the same way. Nothing is fetched.
  A reference into an annotation value such as `default`, or to another
  document, including a well-known meta-schema, fails even where nothing
  uses it. So do plain-name anchors, relative and absolute URIs, and
  dynamic references. `$id` fails everywhere, so no reference resolves
  against a base URI.
- **Recursion.** A reference that leads back to a subschema containing or
  applying it fails, whether the cycle steps into a property, an item or
  nothing at all. Validating a recursive schema can multiply its work at
  each level of the value, and no deadline can interrupt it.
- **Unknown keywords.** Each dialect has an explicit list of keywords,
  independent of the validator's extensions. Anything else fails, such as
  `nullable`. Keywords that begin with `x-`, which a vendor adds for its own
  clients, stay in the schema, but validation ignores them and what is in
  them. Keywords the dialect ignores, such as `then` without `if`,
  also fail where a value is checked against them, though not in a
  definition that nothing uses. `$async` fails because it would turn
  validation into a promise. `unevaluatedItems` and
  `unevaluatedProperties` fail because the validator tracks what was
  evaluated too loosely: after `contains` every item counts, and inherited
  names such as `constructor` count as evaluated properties. A `__proto__`
  key fails in any keyword whose keys are names, such as
  `patternProperties`, because the validator would skip it.
- **Numbers.** `multipleOf` is checked in decimal, on the shortest
  decimal form of each number, so 0.29 is a multiple of 0.01 and
  2.0000009 is not a multiple of 1, whatever the size of the value.
- **Uniqueness.** `uniqueItems` fails unless `items` declares exactly one
  of `string`, `number`, `integer` or `boolean`. Other items are compared
  pairwise, which takes seconds for a large array. Scalars are compared
  with a set, because the validator's own index misses a repeated
  `__proto__`.
- **Expansion.** Counting each subschema once for every path of references
  that reaches it, a subschema may expand to at most 10,000. A definition
  counts where a reference uses it, not where it is declared. Without
  recursion, this bounds how many subschemas apply to each part of the
  value. It counts subschemas, not what each costs to check. Hundreds
  of references to one definition fit. A chain of 12 definitions that each
  refer twice to the one before fails.
- **Formats.** `format` is an annotation and is not asserted. 2020-12
  defines it as an annotation by default and draft-07 leaves assertion
  optional. Asserting would need another dependency and would still have to
  reject or ignore each server's custom formats.
- **Depth.** Each subschema is one level below the schema that contains it,
  whatever the keyword, such as `properties`, `anyOf`, `items` or `$defs`.
  References are not followed. The expansion bound covers what they reach.
- **Validator.** Validation is Ajv's, the validator the MCP SDK uses by
  default. Where Ajv departs from the JSON Schema specification, so does
  this tier, apart from the constructs rejected or replaced above.
- **Evaluation cost.** The caps bound the document, its nesting and its
  reference expansion. They guard against accidents and are not a defence
  against a hostile server. Three costs stay unbounded. A `pattern` or
  `patternProperties` key runs in the backtracking regular-expression
  engine. The validator keeps the errors of every item that fails a
  `contains` and every branch that fails an `anyOf`, copying them as it
  goes, so a failing value can cost time and memory that grow with the
  square of its size. And a subschema counts once toward the expansion
  bound whatever it costs, so an `enum` of thousands of entries that
  references apply thousands of times to each item takes seconds for a
  small array. All of this happens on the event loop, where no deadline
  can interrupt it, so a connection's server can stall the engine or
  exhaust its memory.

### Execution trace

An operator can open a run, follow its call tree and select any invocation
to inspect its **Input**, **Output** or **Error**. The server's HTTP API
returns this trace, and the server's
[web page](../packages/server/README.md#web-page) shows it. The run ID is available on both success and failure. Reading a trace
never executes a task or contacts a model.

```text
support/route-ticket                 succeeded    1.24 s
├─ support/get-ticket                succeeded      18 ms
├─ support/classify-message          succeeded    1.19 s
│  └─ support/look-up-policy         succeeded      12 ms
└─ support/route-if-open             succeeded      21 ms

support/classify-message   ·   inference   ·   attempt 1
Input    { "message": "Where is my parcel?" }
Output   { "category": "order" }
```

The trace has one entry per call. Plain TypeScript between calls leaves no
entry of its own. To see a step, make it a task. This is the analogue of an
n8n node, and the author chooses the granularity.

The engine records the root and each child task or host operation as a
separate invocation. Each has a stable ID, parent ID and position in the
parent's dispatch order. Two identical calls in a loop or `Promise.all()`
stay distinguishable even when they finish in reverse order. Retries group
under the invocation and each attempt stays inspectable.

Capture the input at entry and the validated output at completion, before
the caller can mutate it. On failure, show the error at the failing call
and preserve completed siblings. A tool's reported text appears on the
failed call's `finished` event as `errorText` only when the capture policy
approves the call's whole output. Distinguish missing output from a returned
JSON `null` or a redacted value. Show the pinned revision, driver, status,
timing and reported token usage alongside the payloads. A host tool
names its driver too: `mcp` or `http` for a connection's tools and `host`
for one that names none. Keep progress and rejected model submissions out
of the final output. Conversation capture for inference tasks is opt-in per
engine.

### Authority and budgets

Permission to invoke a named operation is distinct from permission to use
its underlying resource. A caller can send a notification through a task
without receiving the service credential. Children do not inherit their
parent's credentials or tool list.

Bound elapsed time, call depth, tool calls, model requests, tokens and
bytes. A deployment states its ceilings, higher than the defaults if needed,
in its [settings](#settings), which bind each run that
starts once they are stored. A manifest can lower
the limits for its entire subtree, apart from `maxConcurrency`, which counts
one invocation's own calls in flight, to tasks and host tools alike. A
manifest sets it for its own calls, up to the ceiling of the settings.
Reservations debit every ancestor, so concurrent children cannot each spend
the parent's remaining budget. A task's timeout runs until its driver has
opened it and then starts again, so opening, such as waiting for an
inference session, and running each get at most the timeout. Every
ancestor's deadline still bounds both, so a run can last its root task's
open time plus its timeout.
Reject cycles. On expiry or cancellation, revoke
outstanding handles, stop descendants, reject late replies and release
execution capacity when the underlying work has actually stopped.

### Capacity

Saturation waits in two places.

- `maxConcurrency` (default 8) counts one invocation's calls in flight.
  A call past it waits first in, first out, holds nothing and starts no
  work. `maxToolCalls` is charged when the call is made, and the callee's
  own timeout starts when it leaves the queue. If the caller stops first,
  the call never runs. A limit of zero fails every call with `limit`.
- The inference driver holds eight sessions by default across all runs. A request
  past the pool waits in one first-in, first-out queue, and the server
  exports a gauge of waiting requests.

The trace records a call that waited when it leaves the queue, with
`queuedAt`, the time it was made, on its `started` event. A call that never
ran is recorded as started, with a failed or cancelled finish. `busy`
remains only for a second
prompt on a session that already has an active turn.

Plain `Promise.all()` over a long list runs in bounded batches with no
helper and no number for the author to choose. Waiting is bounded by the
deadline, so saturation surfaces as a timeout. Inference tasks that call
inference tasks can fill the session pool with waiting parents. Each then
waits until a deadline frees a session, at worst its own, so every session
is released in the end. Keep that nesting shallow.

Exclusion per key, such as one run per item, is offered as
[leases](#leases). A sandboxed task can be killed before it releases
anything, which leaves a time-to-live as the only recovery. So a lease
always has one and has no owner.

## 2. Drivers

A driver is what runs a tool, and a trace names it on every call. There are
two kinds. They differ in where a tool's definition comes from.

| | Task driver | Connection driver |
| --- | --- | --- |
| Builtin | `typescript`, `inference` | `http`, `mcp` |
| The tool is defined by | A saved task | The external system, or the driver itself |
| The driver is given | The manifest and the source of the task | One connection of the settings |
| Tools per instance | One | Many |
| Can be granted other tools | Yes, through the manifest | No. It is a leaf |

To the engine a call to either kind is input in and output out. A manifest,
a connection entry and a trace all name a driver with the same key,
`driver`, and the names share one namespace.

The host registers drivers. A task driver supplies a `TaskFormat` and a
`TaskDriver`. The format says which options the driver adds and how the
source becomes an artifact. The
driver opens an execution for the engine. A connection driver is a function
from an entry to a connection. The engine and the connection
loader name no driver, so adding one means writing a package named
`driver-<name>` and listing it where the host builds the engine. A task
cannot register a driver, because a driver runs outside the sandbox.

### TypeScript source contract

The source of a TypeScript task is one self-contained module. The
driver's task format strips its types and never executes it. Beside the
source a task has its driver, description, schemas, tool grants and limits.
Handwritten interfaces guide the author. The engine validates against
the manifest's schemas even when the interfaces disagree.

```ts
interface Input {
  /** Ticket in the current support queue. */
  ticketId: string;
  message: string;
}

interface Output {
  queue: "orders" | "general";
  routed: boolean;
}

interface Context {
  tools: {
    getTicket(input: { id: string }): Promise<{
      id: string;
      version: number;
      open: boolean;
      queue: Output["queue"];
      orderId?: string;
    }>;
    classifyMessage(input: { message: string }): Promise<{
      category: "order" | "general" | "uncertain";
    }>;
    routeIfOpen(input: { id: string; version: number; queue: Output["queue"] }): Promise<Output>;
  };
}

export default async function routeTicket(
  input: Input,
  { tools }: Context,
): Promise<Output> {
  const ticket = await tools.getTicket({ id: input.ticketId });
  if (!ticket.open) return { queue: ticket.queue, routed: false };

  const decision = await tools.classifyMessage({ message: input.message });
  const queue = decision.category === "order" && ticket.orderId
    ? "orders"
    : "general";

  return tools.routeIfOpen({ id: ticket.id, version: ticket.version, queue });
}
```

A failed call rejects with an `Error` whose `code` is the engine's failure
code and whose message is generic. No text from the callee reaches the
task. `try`/`catch`, `.catch()` and `Promise.allSettled()` handle it. A
failure nobody handles fails the task with that call's code. The task
cannot catch its own end: its timeout, cancellation or an exhausted budget
it is charged against, such as `maxBytes`. A caught failure of a call that writes may still have taken
effect. The [driver documentation](../packages/driver-typescript/README.md#failed-calls)
gives the rules.

This states every type twice. The schemas are the source of the
types. The [check](../packages/driver-typescript/README.md#generated-types)
generates each task's input, output and tool types from them,
and a task can import them in place of the handwritten interfaces.
The check also reads, from a TypeScript task's types, every place its
code names one of its tools, and reports each grant the code never
names. That reading is truthful only if `tools` is used by name, so the
check refuses a use that would hide which tool is meant, such as
`Object.keys(tools)`, as the
[TypeScript driver](../packages/driver-typescript/README.md#generated-types)
describes.

### Evaluation

Built in `packages/driver-typescript`. Each invocation evaluates the prepared
JavaScript in a fresh QuickJS worker with a narrow JSON call bridge. The
guest receives validated input and functions that call the engine.
Provider credentials, the host environment, module loading, sockets and
process creation stay outside the guest. HTTP and storage reach a task only
as engine-bound tools, so their calls appear in the same trace.

The sandbox supports `async`, `await`, `Promise.all()` and
`Promise.allSettled()`. It removes `Math.random()`, `Promise.race()` and
`Promise.any()`.

Because each invocation starts a fresh worker and VM, a call from one
TypeScript task to another costs about 39 ms when made one after another
on a recent laptop, against under 1 ms for a host tool. A small task
around a network call is fine, and per-item logic in a loop belongs
inline.

### Inference driver

Built in `packages/driver-inference`. Share the model client, credential refresh
and model registry across disposable sessions. Give each session a private
conversation and only its engine-supplied tools. Keep model selection,
reasoning effort, provider retries, context compaction and token reporting
in this adapter. Keep Pi inside this package.

Serialize validated input as task data. Advertise bound tools using their
descriptions and input schemas, forward calls to the engine and expose
validated replies to the model. Use the task's output schema for the
[structured submission](#structured-output) protocol. That terminal
operation belongs to the driver. It cannot invoke another task.

A failed call does not end the task. While the turn is alive, the model
receives an error result for the call and may call other tools or submit.
The result holds the text the tool reported, or else one line with the
failure code, so a failed child task gives only its code. The turn's own
end still ends the task, and the driver's turn limit stops a model that
keeps calling a failing tool.

An inference task publishes the same contract as a TypeScript task. Its
source is the reviewed prompt. For example,
`support/classify-message` takes a message and returns a `category` of
`order`, `general` or `uncertain`. It can consult a read-only
`support/look-up-policy` task and has no binding to route a ticket.

An inference task starts with zero tools. Agent harnesses often supply web
search or file access without a declaration. Here each of those must be a
granted tool. Skill text cannot enable tools, execute bundled scripts or
grant filesystem access. Keep ambient Pi discovery disabled.

## 3. Connections

HTTP and MCP connections are built in `packages/driver-http` and
`packages/driver-mcp`, and `packages/connections` builds them. Its
[documentation](../packages/connections/README.md) describes the
entries. The [HTTP driver](../packages/driver-http/README.md) describes the
`request` tool and the [MCP driver](../packages/driver-mcp/README.md) describes
MCP tools. OpenAPI connections are proposed. A connection is a host-owned link to an external
system. It publishes tools into the [flat namespace](#tools-and-contracts)
under its own name. To the engine a connection is a function that returns host
operations, so dispatch, grants and tracing need no change.

| Driver | Tools it publishes | Notes |
| --- | --- | --- |
| `http` | One `request` tool that takes a method, path, query and body | The host attaches the secret |
| `mcp` | Each tool the server lists | Use the official MCP SDK |
| `openapi` | One tool per operation in the service's specification | Later, through UTCP, when a service publishes a specification |

- **HTTP.** A task over an HTTP connection is the equivalent of a
  preconfigured HTTP Request node saved as a custom node. Bind the
  connection to a base URL. If the task supplied the credential itself,
  the credential would land in captured trace inputs. Every status is a
  result. The tool reports text for only two requests the caller can fix,
  each as a fixed sentence.
- **MCP.** Tools that declare no output schema return their result wrapped
  in an object with a permissive schema. A TypeScript caller sees that
  output untyped. A result flagged as an error fails the call and reports
  the server's text with the credential redacted, or a fixed sentence when
  there is no text or the credential spans text blocks.
- **OpenAPI.** Once a service publishes a specification, its connection
  entry changes driver and the handwritten HTTP wrapper tasks for that
  service are deleted.
- **Secrets.** A connection names a static secret that the server keeps,
  set through its API and never read back, and never one from the host's
  environment. In the database each value is sealed as a JWE under
  a key the host gives at start-up. The
  encryption protects the database, its dumps and its backups. Whoever can
  reach the API can use a stored secret through its connection, but not
  have it sent elsewhere: another scheme, host or port needs the value
  again. Setting or removing a secret builds
  the connections that name it again, with no restart. Refreshing
  third-party OAuth credentials is out of scope.
- **Definition.** A connection is a [setting](#settings), changed through
  the server with no restart.
- **Discovery.** Ask the server for its tools when a run starts. A tool
  description is effectively part of an agent's prompt, so a server change
  can alter behaviour with no change of a task. The check of saved tasks
  reads each connection's contracts as well. A review says which tools could
  not be asked for, and somebody has to accept that.

## 4. Saved tasks and versions

The server keeps tasks and their test cases in its
[database](#6-operational-state). Its
[documentation](../packages/server/README.md#saved-tasks-and-cases) has the
detail.

- **IDs.** A task, a set, a connection and an automation have an ID by which
  all else refers to them. A name is only a label, and so is the one set
  that a task or an automation is in, or the default set. A set holds no other
  set, has no settings and no rights, and only puts them in order. None can
  be called `default`. A rename applies at once and is no change to review.
- **Versions.** Each save of a task or a case is a version that never
  changes. A run pins the versions of all tasks that it reaches, so the
  source that it executed stays readable and a later change does not touch
  it.
- **Draft.** There is one, which differs from what is live by the tasks
  that were edited. A text in it may be wrong, so that a later edit can
  repair it. Saving executes nothing.
- **Publishing.** A review compares the draft with what is live, checks it,
  types included, and says what has to be accepted. A publication makes
  exactly what was reviewed live, and is refused on any error, if it would
  break an enabled [automation](#automations) that works, or if something that
  the review rests on has changed.
- **Rollback.** An earlier state can be made live again, by a review too.
- **Live.** A publication takes no restart. Runs in flight finish on the
  versions that they pinned.

Changing a task changes it for every automation that calls it, as with any
shared function.

## 5. Triggers

A task-backed trigger source is a tool with one fixed shape. A schedule is
not polled and has no cursor.

| | Content |
| --- | --- |
| Input | `{ settings, cursor? }`: the trigger's settings and the cursor stored after the last poll, absent before the first |
| Output | `{ items: [...], cursor? }`: a list of items and an optional next cursor |

- **Task-backed sources.** Any task with this shape. A sandboxed task
  answers a request and exits, so a task-backed source is always polled.
  A source that hands out work lists what is outstanding, builds a key per
  item, or per group that must not be worked on twice at once, and returns
  only the items that `lease/claim` let it win. Polled on a short interval
  with `overlap: true`, it never delivers an item that a run still holds.
- **Builtin sources.** The host implements `schedule` natively. At each
  time a five-field cron expression names, in an optional time zone that
  defaults to UTC, it starts one run with `{ items: [{ scheduledAt }] }`.
  The source `schedule` always means the builtin one. A webhook source can
  follow when an automation needs one.

### Automations

An automation is what starts a task on its own. It is a
[setting](#settings) and no part of a task, so pausing
one or changing its interval publishes nothing.

| Part | Content |
| --- | --- |
| ID | Given when the automation is created and never changed. Keys the trigger's cursor and identifies the automation in history |
| Name | A label for people, shown in logs and failure notices. Renaming an automation disturbs neither its cursor nor its history |
| Set | The one set that people file the automation under, the default set if it names none. Nothing the automation does reads it |
| Task | The task each run starts |
| Trigger | Exactly one: a source, its interval or schedule, whether runs may overlap and the source's settings |
| Input | Fixed values for some of the task's input properties |
| Enabled | Whether the trigger fires |

- **One trigger.** A second trigger on the same task is a second
  automation, with its own name, switch and cursor.
- **Fixed input.** Several automations can start one task and tell it what
  kind of run this is, such as an hourly quick pass and a daily deep
  one. The trigger supplies `items`, the automation supplies the fixed
  values, and the task receives both as its input. A fixed property
  cannot also come from the trigger. The values are JSON and never
  expressions: code that reshapes data belongs in a task.
- **No ambient identity.** A task is not told which automation started it.
  What it needs to know arrives as input, so a test run and a saved case
  supply it like any other value, and renaming an automation changes no
  behaviour. History records the automation of each run it started.
- **Checked against the code.** The server checks an enabled automation when it
  is set and again for each publication: the task and the
  source exist, a source task declares an `items` array in its output, the fixed
  values fit the task's input schema, and that schema requires nothing
  beyond them and `items`. A change that would break an enabled automation
  that works is refused. The check does not compare the item schema with the task's
  input. The engine validates the input when each run starts, and a
  mismatch fails that run. A manual run needs no automation, because any
  task can be invoked by hand.
- **Cursor by ID and source.** The host stores an automation's cursor under
  its ID and its source. Once the code, the settings or a connection of a
  source is another, its next poll waits until an operator chooses whether
  to keep the cursor.
- **Broken is not disabled.** An enabled automation that cannot be started
  stays enabled, the server reports why beside it, and it starts
  once the code or the automation is fixed. It blocks no other change.
- **Two steps.** A new task runs on its own only once an automation names
  it, as n8n separates saving a workflow from activating it.

### What the host does

- Poll each task-backed source on its interval and store its cursor. A
  schedule instead starts one run at each time its expression names.
- Start **one run** for a poll that returns items, with the whole list as
  input. The automation decides how to split the work. Splitting a list in
  code is one line. Collecting separate runs back together is not possible
  without extra plumbing.
- Start no run for a poll that returns nothing.
- Skip a tick while the previous run from the same trigger is still
  active. An automation can opt into overlap.

Acknowledgement belongs to the automation. With a lease-based source, the
automation's own writes complete the item and it calls `lease/release` when
it has finished. After a failed or killed run, the lease expires and the
next poll delivers the item again. The platform adds no acknowledgement
protocol.

### Fanning out

- Call a child task per item. Each call appears in the run's trace.
- Use `Promise.allSettled()` and throw afterwards if any item failed.
  Each rejected entry's reason carries the failure's `code`.
  With `Promise.all()`, the first failure fails the parent and the
  engine cancels the other items in flight.
- At most `maxConcurrency` calls run at a time, and the rest wait.
- All items share the run's budget. Set the batch size in the source's
  settings so the batch fits the deadline.

### Failures

The host runs the task that the settings name as failure task
when a run that a trigger or the API started fails, when a triggered run is
refused, when a source starts failing, when an automation or a connection
breaks, and for a run that was interrupted. Its input names the event, what
it concerns, such as an automation, a run or a failing source, and the error
code, and holds no message or payload. Only a change of state notifies: a
source that stays down notifies once. Each failure is stored and decided
once. One that the failure task cannot be told of, such as while the task is
broken, waits until that is repaired or an operator dismisses it. A failure
of the failure task itself is told to nobody.

## 6. Operational state

### Stores

All of it is in Postgres. The server refuses to start without a database.

Write one SQL adapter per store, for Postgres. Some store tests
run on PGlite, an embedded Postgres that runs in process, which is a
development dependency only. The other database tests run against a real
Postgres server. Two SQL dialects would let differences in listing,
retention and JSON columns surface only in production.

A run is [durable](../packages/server/README.md#durable-runs): each step
that it takes is stored, sealed, before the next one, and a run that the
process left before its first step is taken up again. History is read from
these steps.

### Settings

The server keeps what a deployment runs and reaches, apart from the code.

| Setting | Content |
| --- | --- |
| [Automation](#automations) | A task, one trigger, fixed input and whether it is enabled |
| [Connection](#3-connections) | A name, a driver, an address, the name of the secret it sends and the tools that may be called |
| Server | Run limits, the number of inference sessions, conversation capture and the [failure task](#failures) |

- **Secrets.** A setting never holds a secret, only the name of one.
- **Applied while running.** A change takes no restart. A run in flight
  keeps the limits it started with. What a change takes away can no longer
  be used by a request that has not left yet.
- **Checked.** A change that would break an enabled automation or the failure
  task is refused.
- **Reported, never fatal.** A setting the server cannot use when it
  starts, such as a connection whose secret cannot be read, is
  left out and reported. [The server starts](#architecture) with the rest.
- **Versions.** Settings are stored as versions that never change, and what
  was live at any time can be told.

### Leases

The server has two host tools for leases. `lease/claim` takes entries of `{ key, value? }`, a
time-to-live and an optional limit, tries the entries in order and returns
the value, or else the key, of each entry whose key no unexpired lease
holds, up to the limit.
`lease/release` removes the leases of the keys given. Keys are opaque
strings the automation builds. The claim is atomic, and two claims never both
win a key.

A lease has no owner. Only `lease/release` or its expiry ends it, so a run
that fails or is interrupted keeps the leases it took. The time-to-live
must cover the whole interval from the claim to the end of the work, and it
is also the delay before a failed item is tried again. The [server documentation](../packages/server/README.md#leases)
gives the bounds.

### Key-value store

The server has four host tools over its
`KeyValueStore`, for runtime metadata such as cooldowns, dedupe markers
and notes keyed by an identifier. `kv/get` returns `{ found: true, value }`
for a key, or `{ found: false }` when it holds nothing. `kv/set` stores any
JSON value under a key with an optional time-to-live in seconds, replacing
both the value and the expiry, and returns `{}`. `kv/delete` removes a key
and returns `{}`. `kv/list` returns the entries whose key starts with an
optional prefix, in Unicode code point order of the key, a limit at a time,
100 by default, and `next` when more follow, which the next call passes as
`after`. An entry stops being visible to every tool at the instant its
time-to-live runs out.

Every binding of one of the four must pin `namespace` with `with`, or the
server refuses it and the run fails before the root starts. The caller, a
model included, never sees or sends a namespace, so no caller chooses
one, a binding reaches only the namespace it pins, and two namespaces
never see each other's keys. Granting a task that binds the store grants
what that task does with its own bindings. Nothing in the store can serve as a lock: there is no set-if-absent or
compare-and-set, and the last set wins. Exclusion is the
[lease tools'](#leases) job. The
[server documentation](../packages/server/README.md#key-value-store) gives
the bounds. Typed data tables can follow if an automation needs queries.

### Run history and retention

The engine owns one record per root run, including the entire tree of
child invocations. Tasks and drivers cannot edit history or opt out of it.
Redact sensitive fields before storage and mark omitted data explicitly.
Keep credentials, live Pi sessions and sandbox memory out of history.

After a crash, a run that had saved a step but not its end is
marked as interrupted and never evaluated again, and its effects are left
for reconciliation. Each one is reported to the [failure task](#failures).

The server deletes ended runs by their age and never a run that has not
ended. Its [documentation](../packages/server/README.md#deletion) says when.
Retention by capacity, as follows, is a proposal.

Decide retention after the root finishes. A failed run must still show
successful children, especially writes that completed before the failure.
Rotate the oldest eligible completed runs as units. Protect active runs.
If protected records alone fill the configured capacity, report the
condition and stop admitting new work until space is available.

## 7. Web page

The [page](../packages/web/README.md) in the browser is the main way to
change automations. Every operation of it is an operation of the server, so
that it holds no logic of its own. It edits tasks in the draft, shows what
the check finds, reviews and publishes the draft, changes the settings and
reads runs. Nothing authored in a browser runs with host privileges.

The loop to support is the one n8n offers on its canvas: run one step, see
its output, pin data and write the next step against real values.

### Trying an automation

A test run tries an automation with its effects off unless the request
allows them. Pin a read, let a classifier run and mock a write. Then pin
the classification, edit the routing code and rerun without contacting a
provider. The request sets the mode of each call throughout the
invocation tree, including calls made by nested agents.

| Mode | Applies to | Behavior |
| --- | --- | --- |
| Pinned | Any target, a task included | Answer with a recorded result when a recorded call has the same target and exactly the same input |
| Mocked | Any target, a task included | Answer with a fixed result for any input |
| Live | A host or connection tool whose target the request names | Call the target |
| Refused | Every other host or connection call | Fail the call |

A task call that is neither pinned nor mocked runs, and the calls it makes
follow the same rules, so a task call is never refused. A pin matches
neither the target's revision nor the call's position among others. A mock
is a fixed answer, and a temporary implementation in code is not planned.
Substitute outputs are validated against the target's output schema. A
pin that does not match never makes a call live: a host or connection
call the request does not name is refused. A test run sends no failure
notification, and its lease and key-value state is its own and lasts only
for that run. It can run the tasks of the draft.

A case keeps a test run as a regression test: its input, its answers and the
expected output are saved with the task. One that is saved from a run has an
answer for every call, so it can be run with every service away and nothing
live. It fails if its run fails or its output differs.

## Trust boundary

The operator supplies trusted model choices, instructions, tasks,
connections, schemas and limits. Treat authored schemas as code, including
string patterns. Selecting a tool or schema from task data must resolve to
a reviewed binding.

A connection's contracts come from its server. Choosing the connection is
the trusted act. Validate against the published schemas and never let them
grant access. The foreign tier's caps on a published schema's size,
nesting and reference expansion guard against accidents. They do not stop
a server that sets out to stall the engine or exhaust its memory, for
example with a pattern that backtracks.

Treat each task's input, tool results, model-generated
arguments and submitted values as potentially untrusted data. Never use
them to define schemas or grant permissions. Validate tool arguments and
structured results against the configured schemas. The host must authorize
each action.

## Structured output

A turn without an output schema returns a text result from the final assistant
answer. A turn with a schema returns only a validated value. Represent those
outcomes as distinct result types. Keep assistant progress separate in both modes.

1. Validate the supplied JSON Schema before inference. Reject unsupported schema
   features explicitly. Start with object roots and bounded, local schemas.
   Reserve the name `submit_response` and reject conflicting tool definitions.
2. Register a turn-local driver tool named `submit_response`. Use the supplied
   schema for its arguments. Instruct the model to invoke it alone as its final
   action. No host callback is needed.
3. Inspect the complete tool batch before dispatch. Reject a batch containing
   multiple submissions or a submission alongside another call. Do not execute
   sibling actions from a rejected batch. Ask for a single clean submission.
4. Validate the original submitted value against the authoritative schema with
   type coercion, default insertion and property removal disabled. Return concise
   field paths and validation errors to the same conversation on failure.
5. Capture the first valid submission, finish the turn and return its value
   directly. Ignore subsequent narration. A normal text-only finish, even one
   containing valid JSON, triggers a reminder to submit.
6. Bound correction attempts by a separate retry budget and the original
   deadline. Fail with a structured error on exhaustion. Never return a partial
   object, scrape prose for JSON or restart the whole job to repair formatting.

In the classification example, a missing category or an unrecognized value
triggers feedback. If the next submission is valid, the caller receives
the result envelope.

```json
{
  "type": "structured",
  "output": { "category": "order" }
}
```

Validation guarantees shape. A schema can still admit mistaken conclusions or
narration inside a free-form string. Use narrow enums and dedicated fields for
machine decisions. Apply independent policy checks before consequential actions.

## Embedded Pi implementation

Use the [Pi Coding Agent SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md)
for automatic compaction, context overflow recovery and bounded transient
retries. Pi Agent Core offers the lower-level loop and hooks. Building on it
directly would leave more of those policies to Quasit. Keep the SDK's session
management and supply our own tools and instructions.

- Create one Pi session per Quasit session with `SessionManager.inMemory()`,
  in-memory settings, `noTools: "builtin"` and a controlled resource loader.
  Disable ambient extensions, repository instructions, skills, prompt templates
  and MCP discovery. Supply a task-appropriate system prompt.
- Share provider configuration and credential refresh within a driver. Persist
  only the provider state required to sign in after a restart. Keep credentials
  out of tool arguments, session metadata and telemetry.
- Register only the host tools for this session and the driver's submission
  tool for structured turns. With neither, the model has zero tools. Start
  with sequential tool dispatch within each session. Preserve concurrency
  between sessions.
- Enforce driver limits on active sessions, idle lifetime, elapsed time, model
  turns, tool calls and buffered output. A session can request tighter limits.
  Inference retries and compaction consume the same deadline.
- On cancellation, deadline or shutdown, reject the prompt promptly and
  abort active inference and callbacks. Hold the session slot until Pi has
  restored its hooks and disposed the conversation. An external action
  may have completed. Discard late replies and never replay a write.
- Expose aggregate counters to the host and categorized usage on each
  result. The host can export metrics without running a listener in the
  library. Keep credentials, prompts and tool payloads out of counters.

### Pi integration checks

Pi's [structured output example](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/extensions/structured-output.ts)
uses a terminating tool. The [agent loop](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts)
checks termination across a whole batch, and Pi's
[argument validator](https://github.com/earendil-works/pi/blob/main/packages/ai/src/utils/validation.ts)
can coerce inputs. Prove that the pinned SDK exposes the original arguments
and complete batch before side effects. A callback that sees only normalized
arguments cannot enforce the contract above. If necessary, intercept earlier
in the driver's Pi integration. Keep this a release gate.

Also test the harness with a long non-coding job. Inspect the assembled prompt,
compaction summaries and filesystem writes. Confirm that no coding instructions,
ambient tools or persistent session files appear during recovery.

## Acceptance

These observations cover the engine that exists.

| Test | Required observation |
| --- | --- |
| Saved tasks | Save and publish both task kinds. Publishing a changed dependency affects only subsequent runs |
| Storage adapters | Run the same contract tests against every store implementation. Inspect a run after removing its task |
| Replaceability | Swap a driver or tool behind its contract without recompiling callers. Reject an incompatible schema or unsupported artifact before execution |
| Task registration | Register separate metadata, schemas and compiled code without executing it. Reject invalid schemas and missing required bindings. Reject a result that violates the supplied schema even if it satisfies the TypeScript interface |
| Composition | Exercise all four driver pairings. A TypeScript → inference → TypeScript run validates every hop and reports child usage once |
| Execution trace | Inspect the ticket run by ID. Verify the input and output of each task, including the nested policy lookup. Inspect a failed attempt and its successful retry separately. Reading the trace makes zero tool or model calls |
| Parallel calls | Invoke the same task twice with identical input and complete the calls in reverse order. Each result stays attached to its own invocation even if the parent later edits the returned object |
| History | Restart the host after successful, failed and interrupted runs. Inspect each call tree, including a successful write before a later failure. Confirm redaction, no automatic replay and no credential capture |
| Authority | The classifier cannot route tickets, impersonate another session or grant itself new tools. A legitimate scoped writer can act |
| Sandbox | An isolated TypeScript task has no ambient filesystem, process, credential or network access |
| Lifecycle | Exhaust a shared budget with concurrent children, cancel during a nested call and verify disposal, capacity recovery and rejection of late results |
| Caught failure | A TypeScript parent over `Promise.allSettled()` returns the results of the children that succeeded and the `code` of the one that failed. The trace shows which child failed |
| Capacity | `Promise.all()` over more children than `maxConcurrency` completes with at most that many in flight. A call still waiting at its caller's deadline fails with `timeout` and never runs |
| Leases | A poll of a lease-claiming source never delivers an item whose lease an earlier run still holds. A released or expired lease delivers it again |
| Pinned input | A pinned property is absent from the tool its caller is shown. A call that sends it fails as `invalid`, or as `tool` when a test run refuses the call. A binding that pins a value the target's schema rejects fails the run before the root starts |
| Key-value store | A key with a time-to-live is gone once it expires. A binding of a key-value tool that pins no namespace is refused. Two namespaces do not see each other's keys. Entries survive a restart |

Deployment requires all three retention checks. Unbounded retention is
acceptable only during development and evaluation.

| Test | Required observation |
| --- | --- |
| Retention modes | The default keeps failed runs with their complete call trees. Switching to all runs also keeps successes |
| Configurable caps | Set a low limit in each mode. Verify the store enforces it across restarts and reports when protected records prevent admission |
| Automatic rotation | Exceed the limit and verify that the oldest eligible runs and their owned payloads are removed together. Active runs survive |

## Open questions

- **Embedded Postgres.** PGlite needs a review before anything depends on it.
- **Server API access.** The server can ask for the token that a
  proxy signs for each request, and everybody whom the proxy lets in may do
  everything. Without one, nothing authenticates the API that starts runs and
  reads traces, and it stays on loopback. Who may do what is not decided.
- **Ambient agent tools.** Which search and file tools do existing agents
  rely on, and which connection supplies each?
- **Foreign evaluation.** A server's schema can stall the engine or
  exhaust its memory beyond any deadline: through a `pattern` that
  backtracks, through the errors the validator collects for a failing
  value, or through a costly subschema applied many times. Validate in a
  worker with a deadline and a memory limit, which covers all three, or
  keep adding rules for each case?
- **Foreign recursion.** Recursive foreign schemas are rejected, so a tool
  whose schema describes a tree cannot be bound. Allow them once
  validation runs somewhere a deadline and a memory limit can stop it?

## Out of scope

- Remote execution, worker pools, gateways and a separate control plane.
- Embedding the engine in another program.
- More than one operator: tenants and per-user access to traces.
- Refreshing third-party OAuth credentials.
- Files and shell commands inside a task. Inputs and results are JSON.
