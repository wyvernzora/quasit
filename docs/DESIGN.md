# Quasit design

> You summon a quasit to do your dirty work. You don't trust the quasit
> not to eat your face.

**Design draft.** Quasit is a single-host workflow automation system in the
shape of n8n, with code in place of the canvas. A workflow is a TypeScript
function. A node is anything with a name, a description and input and output
schemas.

The [supervisor](#1-supervisor-and-cell-engine), both [runtimes](#2-runtimes),
a filesystem catalog, a filesystem run store and the inspection CLI exist
today. [Connections](#3-connections), [triggers](#5-triggers), the server,
the [database stores](#6-operational-state), [git versioning](#4-workspace-and-versioning)
and the [web IDE](#7-web-ide) are proposals. The [roadmap](ROADMAP.md) orders
them. Verify implementation status in the source.

The previous [wire implementation](https://github.com/wyvernzora/quasit/tree/archive/wire-v1)
includes the standalone worker, client SDK, protocol and n8n integration.
Remote execution, worker pools and gateways are [out of scope](#out-of-scope).

## Goal

Replace an n8n instance that one person operates. Remove two of its costs.

- A new node needs a packaged custom extension. Define nodes in code instead.
- Data moves between nodes through expressions and templates. Write
  ordinary code instead.

Keep two of its strengths.

- Workflows start on a schedule or from a trigger.
- Every run leaves a trace of what each step received and returned.

Giving up the graph also gives up drag and drop. The editing surface is code.

| n8n | Quasit | Status |
| --- | --- | --- |
| Workflow | TypeScript cell that calls other cells | Built |
| Node, custom node | Cell, or a tool published by a [connection](#3-connections) | Cells built |
| Expressions, item linking | Plain TypeScript | Built |
| AI Agent with an output parser | Inference cell with granted tools and an output schema | Built |
| Execute Workflow | Call the other cell | Built |
| Execution history | [Run trace](#execution-trace), including model turns | Built |
| Credential, MCP Client Tool | [Connection](#3-connections) owned by the host | Proposed |
| Trigger nodes | [Trigger sources](#5-triggers) declared with the workflow | Proposed |
| Error workflow | [On-failure hook](#failures) that invokes a cell | Proposed |
| Data tables | [Key-value store](#key-value-store) first | Proposed |
| Pin data | [Pinned and mock bindings](#trying-a-workflow) | Proposed |
| Canvas editor | [Web IDE](#7-web-ide) over the git workspace | Proposed |
| Draft and published versions | [Draft branches and `main`](#drafts-and-publishing) | Proposed |

## Concepts

| Concept | What it represents |
| --- | --- |
| Cell | An operation with a contract. Its implementation is TypeScript or an inference prompt |
| Tool | Anything callable through a contract. A cell is one example |
| Contract | A name, a description, an input schema and an output schema |
| Connection | A host-owned link to an external system that publishes tools |
| Workflow | A cell that composes other tools |
| Trigger source | A tool that returns the items a workflow should process |
| Invocation | One call of a particular revision of a tool |
| Run | One root invocation and the tree of calls it makes, including attempts, outcomes and usage |
| Session | Disposable runtime state for an invocation, such as a conversation |
| Workspace | The git repository that holds cells and configuration |

## Architecture

```text
  git workspace ---> catalog ------+
  cells, configuration             |
                                   v
  trigger sources ----------> supervisor ----> run trace, key-value store
  CLI, web IDE                     |
                  +----------------+----------------+
                  |                |                |
           TypeScript runtime  inference runtime  connections
           isolated JS context local Pi session   HTTP, MCP
                  |                |                |
                  +------- supervisor.call ---------+
```

The supervisor stays an embeddable library. Two hosts construct it.

| Host | What the host supplies | Lifetime |
| --- | --- | --- |
| Quasit CLI | Workspace catalog and run store | One command |
| Quasit server | Catalog, connections, trigger sources, database stores and the web API | Admit concurrent runs and drain on shutdown |

The **host** supplies artifacts, bindings and policy and decides where
events go. The **supervisor** admits the run, enforces bindings, dispatches
calls and owns cleanup. Cells start with zero ambient authority.

## 1. Supervisor and cell engine

Built in `packages/core`. The [package documentation](../packages/core/README.md)
describes the API.

### Embedding the library

An embedder can pass an in-memory registry of prebuilt cells, install just
one runtime and invoke a cell directly. The core requires no daemon, RPC
round trip, database, editor, provider account or project directory. It
starts no listeners or background schedules on import. Multiple independent
engine instances can run in one process. The compiler and the provider SDK
stay out of the core dependency graph.

Closing an engine stops admission, drains or cancels outstanding work and
disposes its runtimes. The embedder retains ownership of borrowed database
pools, credentials and clients. Libraries propagate errors and cancellation
to the host, which owns process signals and exit codes.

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
never learns whether the target is a catalog cell or a host operation.
Three sources fill the namespace.

- The catalog supplies cells.
- Each [connection](#3-connections) supplies the tools it publishes, under
  the connection's name.
- The host supplies builtins such as the [key-value store](#key-value-store)
  and the schedule [trigger source](#5-triggers).

A cell requests each tool by a local alias and a target name. The host's
policy decides which requests to grant. Resolve the entire reachable graph
before any execution opens. Cycles, missing targets and incompatible
bindings fail before the root starts.

The engine stays independent of Pi, the TypeScript compiler, any particular
sandbox and the transport. Each runtime implements the same small interface
in [`cell-runtime.ts`](../packages/core/src/cell-runtime.ts). A host
operation implements `HostTool` in [`invocation.ts`](../packages/core/src/invocation.ts).
Cell source cannot register runtimes or host operations.

### Calling a cell

All caller and callee combinations use the same dispatcher. A TypeScript
caller sees an async function. An inference caller sees a tool name,
description and argument schema. A callee receives validated input regardless
of who called it. Each invocation returns one validated result or a typed
failure, with progress and usage carried separately.

1. Open a run record and validate input before allocating runtime capacity.
2. Resolve each call against the active invocation's tool bindings. Derive
   identity from the supervisor's handle. Never accept an argument that
   selects a caller, session, credential or arbitrary cell revision.
3. Authorize the call, charge its budget and validate arguments before
   dispatch. For a cell, create an isolated child with its own approved
   grants. For a host operation, call its executor with an abort signal.
4. Validate the return value before exposing it to the parent.
   Record the outcome, release the child's resources and propagate failure
   or cancellation to the waiting caller.

Dispose each opened execution on every exit path, including validation
failure. A failed open must release any partially acquired resources.
Do not discard a known outcome or rerun a successful operation because
cleanup failed. Report cleanup failures separately.

### Schema validation

Use two tiers.

| Contract | Validation |
| --- | --- |
| Authored: cells and structured submissions | The [strict draft-07 subset](../packages/core/src/compile-schema.ts) with object roots, 32 KiB per schema and 12 nested levels |
| Foreign: tools published by a connection | Full JSON Schema, with the same size and depth caps |

Both tiers validate the original value with type coercion, default insertion
and property removal disabled. Today every tool goes through the strict
subset, which rejects keywords such as `$ref`, `anyOf`, `format` and
`default`. A third-party server's schemas are not ours to restrict, so the
foreign tier is required before connections work. Never drop a constraint
to make a schema compile.

### Execution trace

An operator can open a run, follow its call tree and select any invocation
to inspect its **Input**, **Output** or **Error**. The CLI and a future web
IDE read the same trace through the library. The run ID is available on
both success and failure. Reading a trace never executes a cell or contacts
a model.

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
entry of its own. To see a step, make it a cell. This is the analogue of an
n8n node, and the author chooses the granularity.

The supervisor records the root and each child cell or host operation as a
separate invocation. Each has a stable ID, parent ID and position in the
parent's dispatch order. Two identical calls in a loop or `Promise.all()`
stay distinguishable even when they finish in reverse order. Retries group
under the invocation and each attempt stays inspectable.

Capture the input at entry and the validated output at completion, before
the caller can mutate it. On failure, show the error at the failing call
and preserve completed siblings. Distinguish missing output from a returned
JSON `null` or a redacted value. Show the pinned revision, runtime, status,
timing and reported token usage alongside the payloads. Keep progress and
rejected model submissions out of the final output. Conversation capture
for inference cells is opt-in per engine.

### Authority and budgets

Permission to invoke a named operation is distinct from permission to use
its underlying resource. A caller can send a notification through a cell
without receiving the service credential. Children do not inherit their
parent's credentials or tool list.

Bound elapsed time, call depth, tool calls, model requests, tokens and
bytes. A manifest can lower the limits for its entire subtree. Reservations
debit every ancestor, so concurrent children cannot each spend the parent's
remaining budget. Reject cycles. On expiry or cancellation, revoke
outstanding handles, stop descendants, reject late replies and release
execution capacity when the underlying work has actually stopped.

### Capacity

Today a saturated call fails at once with `busy`, in two places.

- `maxConcurrency` (default 8) counts every active call below the root,
  at all depths. A fan-out of nested calls shares those eight slots.
- The inference runtime admits eight sessions across all runs.

`Promise.all()` over twenty items therefore rejects twelve of them.
Replace rejection with waiting.

- Limit how many direct children one invocation may have in flight.
  A parent's own slot no longer counts against its children.
- Queue calls beyond the limit in the supervisor. A queued call holds
  nothing and waits within its caller's deadline.
- Queue inference sessions the same way across runs.

Plain `Promise.all()` over a long list then runs in bounded batches with no
helper and no number for the author to choose. Waiting is bounded by the
deadline, so saturation surfaces as a timeout. Inference cells that call
inference cells can fill the session pool with waiting parents. Keep that
nesting shallow until it has a test.

Per-key mutual exclusion, such as one run per series, is
[deferred](#open-questions). Offer no lock tools. A sandboxed cell can be
killed before it releases a lock, which leaves a time-to-live as the only
recovery.

## 2. Runtimes

### TypeScript source contract

Today each `cells/<name>/` contains `cell.yaml` and exactly one
implementation. The [catalog](../packages/catalog/README.md) reads the
manifest, strips types from a self-contained `cell.ts` and never executes
it. The manifest declares the runtime, description, schemas, tool requests
and limits. Handwritten interfaces guide the author. The supervisor
validates against the manifest's schemas even when the interfaces disagree.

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

This format states every type twice and is temporary. The target is one
ordinary TypeScript file.

- Imports declare dependencies. Importing another cell and calling it is a
  supervised call, checked against the callee's real signature. The
  handwritten `Context` goes away.
- The input and output schemas come from the function's declared types.
- Preparation stays static. Loading a cell still never executes it.

```ts
// Sketch of the target format.
import getTicket from "../get-ticket/cell";
import routeIfOpen from "../route-if-open/cell";

/** Choose a queue and route the ticket if it is still open. */
export default async function routeTicket(input: Input): Promise<Output> {
  const ticket = await getTicket({ id: input.ticketId });
  if (!ticket.open) return { queue: ticket.queue, routed: false };
  return routeIfOpen({ id: ticket.id, version: ticket.version, queue: "general" });
}
```

The target format needs a whole-program type check and a bundler in the
catalog, where today there is a single-file transpile. Four details are
[open](#open-questions): constraints that types cannot express, union types
and the strict subset, which imports become supervised calls, and where an
inference cell declares its grants.

### Evaluation

Built in `packages/sandbox`. Each invocation evaluates the prepared
JavaScript in a fresh QuickJS worker with a narrow JSON call bridge. The
guest receives validated input and functions that call the supervisor.
Provider credentials, the host environment, module loading, sockets and
process creation stay outside the guest. HTTP and storage reach a cell only
as supervisor-bound tools, so their calls appear in the same trace.

The sandbox supports `async`, `await`, `Promise.all()` and
`Promise.allSettled()`. It removes `Math.random()`, `Promise.race()` and
`Promise.any()`.

### Inference runtime

Built in `packages/runtime`. Share the inference engine, credential refresh
and model registry across disposable sessions. Give each session a private
conversation and only its supervisor-supplied tools. Keep model selection,
reasoning effort, provider retries, context compaction and token reporting
in this adapter. Keep Pi inside this package.

Serialize validated input as task data. Advertise bound tools using their
descriptions and input schemas, forward calls to the supervisor and expose
validated replies to the model. Use the cell's output schema for the
[structured submission](#structured-output) protocol. That terminal
operation belongs to the runtime. It cannot invoke another cell.

An inference cell publishes the same contract as a TypeScript cell. Its
`cell.md` contains the reviewed prompt. For example,
`support/classify-message` takes a message and returns a `category` of
`order`, `general` or `uncertain`. It can consult a read-only
`support/look-up-policy` cell and has no binding to route a ticket.

An inference cell starts with zero tools. Agent harnesses often supply web
search or file access without a declaration. Here each of those must be a
granted tool. Skill text cannot enable tools, execute bundled scripts or
grant filesystem access. Keep ambient Pi discovery disabled.

## 3. Connections

Proposed. A connection is a host-owned link to an external system. It
publishes tools into the [flat namespace](#tools-and-contracts) under its
own name. To the engine a connection is a function that returns host
operations, so dispatch, grants and tracing need no change.

```yaml
# connections.yaml (sketch)
tickets-api:
  type: http
  baseUrl: https://tickets.internal.example
  auth: { header: Authorization, secret: TICKETS_TOKEN }
policy:
  type: mcp
  url: https://policy.internal.example/mcp
```

| Type | Tools it publishes | Notes |
| --- | --- | --- |
| `http` | One `request` tool that takes a method, path, query and body | The host attaches the secret. The cell never sees it |
| `mcp` | Each tool the server lists | Use the official MCP SDK |
| `openapi` | One tool per operation in the service's specification | Later, through UTCP, when a service publishes a specification |

- **HTTP.** A cell over an HTTP connection is the equivalent of a
  preconfigured HTTP Request node saved as a custom node. Bind the
  connection to a base URL. If the cell supplied the credential itself,
  the credential would land in captured trace inputs.
- **MCP.** Tools that declare no output schema return their result wrapped
  in an object with a permissive schema. A TypeScript caller sees that
  output untyped.
- **OpenAPI.** Once a service publishes a specification, its connection
  entry changes type and the handwritten HTTP wrapper cells for that
  service are deleted.
- **Secrets.** Read static secrets from the host's environment by
  reference. Refreshing third-party OAuth credentials is out of scope.
- **Discovery.** Ask the server for its tools when a run starts. A tool
  description is effectively part of an agent's prompt, so a server change
  can alter behaviour with no workspace change. When TypeScript cells
  import connection tools with types, commit a snapshot of each
  connection's contracts to the workspace. Type checking then works
  offline, runs pin the contract and a server change appears as a diff.

## 4. Workspace and versioning

Proposed, apart from the filesystem layout.

### Layout

The workspace is a git repository. Git holds authored content. A
[database](#6-operational-state) holds operational state.

```text
<workspace>/
├── connections.yaml
├── cells/
│   └── support/
│       ├── route-ticket/
│       │   ├── cell.yaml
│       │   └── cell.ts
│       └── classify-message/
│           ├── cell.yaml
│           └── cell.md
└── vendor/
    └── tickets-service/        submodule of the service's repository
```

Today the CLI reads `cells/` and writes `history/<runId>/` under the current
directory. Loading a cell never executes its code. Names and targets never
select files.

### Runs pin a commit

Every run executes a commit and records its hash. A catalog reads cells
from the object store at that commit and caches by hash, since commits are
immutable. Execution needs no working tree. The hash identifies the code
for the whole dependency closure, so an old trace stays readable for as
long as its commit is reachable. The per-cell revision ID remains the
content hash of the manifest and prepared artifact.

### Drafts and publishing

A draft is a branch cut from `main` for one change. Publishing is a
squash-merge into `main`. This is the pull-request flow, so the web IDE and
a git client are two front ends to one mechanism.

- **Save.** Each save in the web IDE is a commit on the draft branch. The
  server pushes the branch so the same draft can continue from a laptop.
- **Test.** A run from the IDE executes the draft's head commit. Triggers
  never read a draft branch.
- **Publish.** From the IDE, the server squash-merges and pushes. From
  GitHub, merge a pull request. Either way `main` gains one commit.
- **Deploy.** Triggers run the server's local `main`. A pull fast-forwards
  it to the remote. Pull by hand at first. The pull is the gate where a
  later check, such as an automated audit, would sit.
- **Conflicts.** The server never merges by hand. If the squash conflicts,
  refuse the publish and resolve it with git.
- **History.** Never rewrite `main`. Refuse a non-fast-forward update and
  treat it as an incident, because published runs point at its commits.
- **Access.** The server holds a deploy key that can push to `main`.
- **Expiry.** A draft is merged when its cells no longer differ from
  `main`. Delete a merged draft branch and the traces of its test runs
  together, some time after publishing. A trace without its commit no
  longer makes sense. Keep an unpublished draft until someone deletes it.

Changing a cell changes it for every workflow that calls it, as with any
shared function.

### External cells

A service can own the cells that wrap it. A bundle uses the same source
layout as `cells/`. The service keeps it in its own repository, where the
cells change together with the API they call.

- Add the service's repository to the workspace as a submodule. A submodule
  mounts a whole repository, so a workspace entry maps one of its
  subdirectories to a namespace.
- A bundle's cells may bind only to tools in their own namespace unless
  the workspace grants more.
- A version bump is an ordinary commit that passes through the same pull
  gate. One deployed hash still identifies everything a run executed.

```yaml
# mounts.yaml (sketch)
tickets: vendor/tickets-service/integrations/quasit/cells
```

## 5. Triggers

Proposed. A trigger source is a tool with one fixed shape.

| | Content |
| --- | --- |
| Input | The trigger's settings and an optional cursor |
| Output | A list of items and an optional next cursor |

- **Cell-backed sources.** Any cell with this shape, such as one that
  claims work from a queue under a lease. A sandboxed cell answers a
  request and exits, so a cell-backed source is always polled.
- **Builtin sources.** The host implements `schedule` natively behind the
  same contract. A webhook source can follow when a workflow needs one.

Declare triggers with the workflow, so publishing a workflow publishes its
triggers. A workflow can have several. Check the source's item schema
against the workflow's input schema at bind time. A manual run needs no
trigger, because any cell can be invoked by hand.

```yaml
# In the workflow's manifest (sketch)
triggers:
  - source: support/claim-tickets
    every: 1m
    with: { leaseSeconds: 600, limit: 5 }
  - source: schedule
    with: { cron: "0 * * * *" }
```

### What the host does

- Poll each source on its interval and store its cursor.
- Start **one run** for a poll that returns items, with the whole list as
  input. The workflow decides how to split the work. Splitting a list in
  code is one line. Collecting separate runs back together is not possible
  without extra plumbing.
- Start no run for a poll that returns nothing.
- Skip a tick while the previous run from the same trigger is still
  active. A workflow can opt into overlap.

Acknowledgement belongs to the workflow. With a lease-based source, the
workflow's own writes complete the item and an expired lease redelivers it
after a crash. The platform adds no acknowledgement protocol and no
durable resume.

### Fanning out

- Call a child cell per item. Each call appears in the run's trace.
- Use `Promise.allSettled()` and throw afterwards if any item failed.
  With `Promise.all()`, the first failure fails the parent and the
  supervisor cancels the other items in flight.
- All items share the run's budget. Set the batch size in the source's
  settings so the batch fits the deadline.

### Failures

The host invokes a configured cell when a run or a poll fails, with the
run ID, the workflow name and the error code. Record every failed poll.
How to avoid one notification per minute while a source is down is
[open](#open-questions).

## 6. Operational state

Proposed, apart from the run store interfaces.

### Stores

Keep stores behind domain interfaces. [`RunStore`](../packages/core/src/run-store.ts)
has in-memory and filesystem adapters today. Trigger cursors and the
key-value store get the same treatment.

Write one SQL adapter per store, for Postgres. Development and tests use
PGlite, an embedded Postgres that runs in process, pending a review of the
library. Two SQL dialects would let differences in listing, retention and
JSON columns surface only in production.

Only the supervisor writes history. Inspection needs just a `RunReader`.
The supervisor assigns run and invocation IDs, orders events, redacts
payloads and applies retention policy. The store owns serialization,
atomic creation and ordered persistence.

### Key-value store

A builtin set of tools for runtime metadata: get, set with an optional
time-to-live, delete and list by key prefix. It covers cooldowns, dedupe
markers and notes keyed by an identifier. Scope each binding to a
namespace. Leave out set-if-absent so the store is not used to build
locks. Typed data tables can follow if a workflow needs queries.

### Run history and retention

The supervisor owns one record per root run, including the entire tree of
child invocations. Cells and runtimes cannot edit history or opt out of it.
Redact sensitive fields before storage and mark omitted data explicitly.
Keep credentials, live Pi sessions and sandbox memory out of history.

After a crash, mark unfinished runs as interrupted and leave their effects
for reconciliation. A redacted trace may omit values needed to reconstruct
execution and must never serve as an automatic replay cache.

| Stage | Retention policy |
| --- | --- |
| Now | Retain all runs across restarts. No cap or automatic rotation |
| Deployment | Default to retaining failed runs. Allow operators to retain all runs instead. Both modes support configurable caps and automatic rotation |

Decide retention after the root finishes. A failed run must still show
successful children, especially writes that completed before the failure.
Rotate the oldest eligible completed runs as units. Protect active runs.
If protected records alone fill the configured capacity, report the
condition and stop admitting new work until space is available. Traces of
draft test runs [expire with their draft](#drafts-and-publishing).

## 7. Web IDE

Proposed, and last in the build order. The IDE edits draft branches in the
workspace, so everything written in it is sandboxed cell code. Nothing
authored in a browser runs with host privileges.

The loop to support is the one n8n offers on its canvas: run one step, see
its output, pin data and write the next step against real values. Show
source diagnostics, a schema-driven form for sample input and the
supervisor's [execution trace](#execution-trace). On publish, list the
files in the workflow's dependency closure that differ from `main`.

### Trying a workflow

Pin a read, run a classifier live and mock a write. Then pin the
classification, edit the routing code and rerun without contacting a
provider. The supervisor applies test bindings throughout the invocation
tree, including calls made by nested agents.

| Binding | Behavior |
| --- | --- |
| Live / record | Call an authorized target. Record mode also captures an explicitly approved fixture |
| Pinned | Match the target revision, arguments and call occurrence to a captured result |
| Mock / stub | Supply a fixed response or a temporary sandboxed implementation |
| Fail / disabled | Simulate an error or reject unexpected use of a capability |

Validate substitute outputs too. A missing fixture must fail a pinned call
without falling through to live execution. Default consequential operations
to disabled in a draft run. Keep test bindings out of `main`.

## Trust boundary

The operator supplies trusted model choices, instructions, cells,
connections, schemas and limits. Treat authored schemas as code, including
string patterns. Selecting a tool or schema from task data must resolve to
a reviewed binding.

A connection's contracts come from its server. Choosing the connection is
the trusted act. Validate against the published schemas and never let them
grant access.

Treat each task prompt and its input, tool results, model-generated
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
2. Register a turn-local runtime tool named `submit_response`. Use the supplied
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
- Share provider configuration and credential refresh within a runtime. Persist
  only the provider state required to sign in after a restart. Keep credentials
  out of tool arguments, session metadata and telemetry.
- Register only the host tools for this session and the runtime submission
  tool for structured turns. With neither, the model has zero tools. Start
  with sequential tool dispatch within each session. Preserve concurrency
  between sessions.
- Enforce runtime limits on active sessions, idle lifetime, elapsed time, model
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
in the runtime integration. Keep this a release gate.

Also test the harness with a long non-coding task. Inspect the assembled prompt,
compaction summaries and filesystem writes. Confirm that no coding instructions,
ambient tools or persistent session files appear during recovery.

## Acceptance

The [roadmap](ROADMAP.md) carries an exit test for each proposed phase.
These observations cover the engine that exists.

| Test | Required observation |
| --- | --- |
| Embedding | Execute the same artifact from a CLI and a server. Closing one engine leaves the other engine and borrowed clients usable |
| Workspace | Load both cell kinds from a temporary working directory. Reject missing or conflicting files. Editing a dependency affects only subsequent runs |
| Storage adapters | Run the same contract tests against every store implementation. Swap the catalog and history independently. Inspect a run after removing its source, with no runtime or provider installed |
| Replaceability | Swap a runtime or tool behind its contract without recompiling callers. Reject an incompatible schema or unsupported artifact before execution |
| Cell registration | Register separate metadata, schemas and compiled code without executing it. Reject invalid schemas and missing required bindings. Reject a result that violates the supplied schema even if it satisfies the TypeScript interface |
| Composition | Exercise all four runtime pairings. A TypeScript → inference → TypeScript run validates every hop and reports child usage once |
| Same host | Run the ticket fixture with no listening sockets. Verify the policy call reaches the supervisor |
| Execution trace | Inspect the ticket run by ID. Verify the input and output of each cell, including the nested policy lookup. Inspect a failed attempt and its successful retry separately. Reading the trace makes zero tool or model calls |
| Parallel calls | Invoke the same cell twice with identical input and complete the calls in reverse order. Each result stays attached to its own invocation even if the parent later edits the returned object |
| History | Restart the host after successful, failed and interrupted runs. Inspect each call tree, including a successful write before a later failure. Confirm redaction, no automatic replay and no credential capture |
| Authority | The classifier cannot route tickets, impersonate another session or grant itself new tools. A legitimate scoped writer can act |
| Sandbox | An isolated TypeScript cell has no ambient filesystem, process, credential or network access |
| Lifecycle | Exhaust a shared budget with concurrent children, cancel during a nested call and verify disposal, capacity recovery and rejection of late results |

Tests that expect a saturated call to fail with `busy` change when
[capacity](#capacity) starts to wait.

Deployment requires all three retention checks. Unbounded retention is
acceptable only during development and evaluation.

| Test | Required observation |
| --- | --- |
| Retention modes | The default keeps failed runs with their complete call trees. Switching to all runs also keeps successes |
| Configurable caps | Set a low limit in each mode. Verify the store enforces it across restarts and reports when protected records prevent admission |
| Automatic rotation | Exceed the limit and verify that the oldest eligible runs and their owned payloads are removed together. Active runs survive |

## Open questions

- **Publishing while behind.** Should the web IDE refuse a publish while
  the remote `main` has commits the server has not pulled? Refusing keeps
  a publish from deploying unrelated changes as a side effect.
- **Embedded Postgres.** PGlite needs a review before anything depends on it.
- **Ambient agent tools.** Which search and file tools do existing agents
  rely on, and which connection supplies each?
- **Failure floods.** A source that stays down fails every poll. Record
  each failure and notify on a change of state?
- **Per-key exclusion.** Skipping overlapping ticks covers a workflow that
  outlasts its interval. Two workflows that touch the same entity can still
  collide, and the external system remains the guard. Revisit if that
  proves insufficient. A key held by the supervisor for the length of one
  call needs no time-to-live.
- **Types to schemas.** Constraints such as `pattern` and `minimum` have no
  TypeScript type. Generators emit `$ref` and `anyOf` for unions, which the
  strict subset rejects.
- **Imports as calls.** Which imports become supervised calls and which
  are bundled as plain code? How does an inference cell declare its grants?
- **Cost of a call.** Each TypeScript invocation starts a fresh worker.
  Measure it before recommending cells as small as an n8n IF node.

## Out of scope

- Remote execution, worker pools, gateways and a separate control plane.
- More than one operator: tenants, per-user access to traces and review
  workflows beyond git.
- A draft store or revision database beside git.
- Durable execution: waiting, resuming, replaying and approval gates.
  Recovery is redelivery by the trigger source.
- Refreshing third-party OAuth credentials.
- Files and shell commands inside a cell. Inputs and results are JSON.
