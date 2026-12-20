# Quasit design

> You summon a quasit to do your dirty work. You don't trust the quasit
> not to eat your face.

**Design draft.** The MVP runs on one host. Today an application can
[embed the Pi inference runtime](../README.md), supply tools as local
functions and receive a validated result. The general supervisor and
TypeScript runtime are the next steps. The web IDE, control plane and
durable execution are later proposals.

The previous [wire implementation](https://github.com/wyvernzora/quasit/tree/archive/wire-v1)
includes the standalone worker, client SDK, protocol and n8n integration.
Remote execution, worker pools and gateways are outside the MVP.

Start with the [architecture](#architecture) and [embedding example](#embedding-the-library).
For the authoring experience, see [the ticket example](#source-contract),
[drafts and fixtures](#control-plane-and-authoring) and
[acceptance criteria](#implementation-sequence-and-acceptance).

## The problem

Most of a workflow can run as ordinary code. A small part may need judgment.
For example, a support system can look up an order, check eligibility and
route a ticket using explicit rules. It may need a model to interpret an
ambiguous message. Giving that model the credentials to change the order
would grant it authority it never needs.

An author should be able to write the workflow in TypeScript, attach a
function that supplies judgment, try it against pinned data and inspect every
call. An operator needs to know which code ran, what it could access, what it
changed and what can safely be retried.

Carry three guarantees from the inference runtime into the general engine.
Each invocation owns disposable state. Callers receive a typed outcome
separate from progress and earlier attempts. The supervisor bounds work,
including nested calls, and reports uncertainty when cancellation races
an external action.

## Architecture

Build three independently testable parts.

1. [Supervisor and cell engine](#1-supervisor-and-cell-engine) — runs cells
   with pluggable runtimes and tools. It can run with just a test runtime.
2. [TypeScript runtime](#2-typescript-runtime) — compiles a single source
   file and evaluates its JavaScript in a fresh sandbox.
3. [Inference runtime](#3-inference-runtime) — drives a model to a validated
   result using only the tools supplied by the supervisor.

A **cell** defines an operation. An **invocation** runs a particular revision
of that operation. A **tool** is a named capability to call a cell or a
host-supplied operation. A **workflow** is a cell that composes other cells.
Ship the supervisor as an **embeddable library**. A CLI, an existing application
and an automation server can each construct the same engine and choose the
runtimes and tools they need. The host owns scheduling, storage and any user interface.

```text
  Web IDE / Git -> optional control plane -> automation server
                                                  |
  CLI / business application ---------------------+
                                                  |
                                embedded supervisor -> events
                                   /            \
                     TypeScript runtime        Inference runtime
                     isolated JS context       local Pi session
                                   \            /
                                  supervisor.call
                                         |
                               bound cells and tools
```

The **host** establishes caller identity and policy, supplies artifacts and
bindings, and decides where events go. A server can use a **control plane**
to manage these across deployments. The **supervisor** checks the caller's
authority, admits the run, enforces bindings, dispatches calls and owns
cleanup. Cells start with zero ambient authority.

| Concept | What it represents |
| --- | --- |
| Resource | A scoped handle to an external system, such as a particular table or authenticated HTTP operation |
| Skill | Versioned instructions and optional reference material for an inference cell |
| Trigger | A rule that starts a root invocation with a validated input |
| Run | One root invocation and the tree of calls it makes, including attempts, outcomes and usage |
| Session | Disposable runtime state for an invocation, such as a conversation or a scratch filesystem |

## 1. Supervisor and cell engine

### Embedding the library

An embedder can pass an in-memory registry of prebuilt cells, install just
one runtime and invoke a cell directly. The core requires no daemon, RPC
round trip, database, editor, provider account or project directory. It
starts no listeners or background schedules on import. Allow multiple
independent engine instances in one process. Keep the compiler and the
provider SDK out of the core dependency graph.

```ts
// Proposed API. The CLI supplies the compiled cell and its allowed reader.
async function runBuildCheck(input: BuildInput, signal: AbortSignal) {
  const engine = createEngine({
    runtimes: { typescript: createTypeScriptRuntime() },
    cells: [checkBuild],
    tools: { readManifest: manifestReader },
    policy: buildPolicy,
  });

  try {
    const result = await engine.invoke(checkBuild, input, { signal });
    return result.output;
  } finally {
    await engine.close();
  }
}
```

The example runs inside the CLI's async entry point. The CLI can supply a
reader scoped to one build manifest without giving the cell general access
to the checkout. Registration makes an operation available for binding.
The cell receives only the subset its contract requests and policy permits.

| Host | What the host supplies | Lifetime |
| --- | --- | --- |
| Build tool or CLI | Local artifacts, scoped file operations or fixtures, exit status mapping | One command, no persisted state required |
| Business application | Its authenticated principal, tenant-scoped operations and application policy | Reuse an engine across requests with fresh per-invocation grants |
| Automation server | Authentication, registry, admission policy, scheduling, persistence and event consumers | Admit concurrent runs, drain on shutdown and recover eligible work |

Keep the invocation path identical across hosts. The supervisor calls
registered runtimes and host tools directly. An application can expose
its own API around this library. It owns authentication and authorization
at that boundary. Embedded native plugins run with host privileges.

Closing an engine stops admission, drains or cancels outstanding work and
disposes its runtimes. The embedder retains ownership of borrowed database
pools, credentials and clients. Libraries propagate errors and cancellation
to the host, which owns process signals and exit codes.

### Extension points

Keep the engine independent of Pi, the TypeScript compiler, any particular
sandbox and the transport. It owns the invocation lifecycle and a registry
of trusted runtime implementations. Each runtime implements the same small
interface. Each tool binding pairs a contract with a dispatcher known only
to the supervisor. The following sketch describes the host interfaces.

```ts
interface Contract {
  name: string;
  description: string;
  input: JsonSchema;
  output: JsonSchema;
}

interface HostTool {
  contract: Contract;
  execute(input: JsonObject, signal: AbortSignal): Promise<JsonObject>;
}

interface Invocation {
  signal: AbortSignal;
  limits: Readonly<Limits>;
  tools: readonly Contract[];
  call(name: string, input: JsonObject): Promise<JsonObject>;
  emit(event: Progress | Usage): void;
}

interface CellRuntime {
  open(artifact: Artifact, contract: Contract, invocation: Invocation): Promise<Execution>;
  close(): Promise<void>;
}

interface Execution {
  run(input: JsonObject): Promise<JsonObject>;
  dispose(): Promise<void>;
}
```

Resolve the runtime by its registered kind and supported artifact version
before starting work. The manifest carries the contract and requested
capabilities. Only the selected runtime interprets the implementation
artifact. The host can install a new runtime without changing the dispatcher.
Cell source cannot register runtime plugins.

Resolve tool names once per invocation. A binding can target another cell
or a `HostTool`, such as a scoped API client, SDK callback or test stub.
Changing the binding leaves the caller unchanged. Only the supervisor
holds the target and grants. Runtimes adapt the tool list and call
interface to their guests. A runtime can also serve a cell with no tools.
Protect progress and accounting channels from guest code and keep them
separate from the return value.

### Calling a cell

All four caller and callee combinations use the same dispatcher. A TypeScript
caller sees a typed async function. An inference caller sees a tool name,
description and argument schema. A callee receives validated input regardless
of who called it. Each invocation returns one validated result or a typed
failure, with progress and usage carried separately.

1. Bind the root invocation to its caller and deployment. Validate input,
   reserve capacity and allocate a fresh runtime context.
2. Resolve each call against the active invocation's tool bindings. Derive
   identity from the supervisor's handle. Never accept an argument that
   selects a caller, session, credential or arbitrary cell revision.
3. Authorize the call, charge its budget and validate arguments before
   dispatch. For a cell, create an isolated child with its own approved
   grants. For a host tool, call its bound executor with an abort signal.
4. Validate the return value before exposing it to the parent.
   Record the outcome, release the child's resources and propagate failure
   or cancellation to the waiting caller.

Dispose each opened execution on every exit path, including validation
failure. A failed open must release any partially acquired resources.
Do not discard a known outcome or rerun a successful operation because
cleanup failed. Report cleanup failures separately.

### Authority and budgets

Permission to invoke a named operation is distinct from permission to use
its underlying resource. A caller can send a notification through a deployed
cell without receiving the service credential. Review the cell's allowed
callers and constrain the destination and arguments inside that operation.
Children do not inherit their parent's workspace, credentials or tool list.
For ad hoc delegation, a parent can pass only a subset of its own grants.
Privileged operations require an explicit, separately authorized binding.

Bound elapsed time, active children, call depth, tool calls, memory, scratch
space, model requests, tokens and bytes. Reserve shared capacity before
dispatch so concurrent children cannot each spend the parent's remaining
budget. Count calls from shells and generated code too. Reject cycles or
bound recursion explicitly. If an inference child needs a slot and all slots
are occupied, fail promptly with `busy` so the parent can unwind. On expiry or
cancellation, revoke outstanding handles, stop descendants, reject late
replies and reclaim the workspace.
Release execution capacity when the underlying work has actually stopped.

### Session tools and working files

The MVP uses JSON inputs and results. If later cells need files or shell
commands, supply them through optional bindings with a shared view of the
session filesystem.

| Virtual path | Access and lifetime |
| --- | --- |
| `/skills` | Selected, immutable skill revision and references |
| `/input` | Read-only input snapshot |
| `/results` | Tool-managed data scoped to the session |
| `/workspace`, `/output` | Bounded private scratch files, discarded on disposal |

Make `read`, `write` and `bash` use the same filesystem and grants. A virtual
shell such as `just-bash` could support pipelines and JSON queries over large
tool responses. A tool can return a path, size and record count so the model
can inspect a small subset. Account for intermediate data even when only the
summary enters model context. Export a file only through an explicit binding.
The cell still has to return a value matching its output contract.

Keep shell networking off by default. Route custom commands and approved
HTTP, MCP or UTCP operations through the same supervisor checks. Distinguish
URL policies from raw network ranges and enforce policy at connection time,
including redirects. A native shell would require OS-enforced filesystem,
network and process isolation for all descendants. A session ID and working
directory alone cannot provide that. Defer native execution until that
boundary is tested.

## 2. TypeScript runtime

### Source contract

Keep the input and output **interfaces in the same source file** as the
implementation. Read the contract from the default export's first parameter
and promised return type. The names `Input` and `Output` are conventional.
The second parameter is the generated, invocation-specific `Context`. It
never appears in the caller's input.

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

/**
 * Route an open ticket to an eligible queue.
 *
 * @cell support/route-ticket
 * @tool support/get-ticket
 * @tool support/classify-message
 * @tool support/route-if-open
 * @timeout 30s
 * @memory 64MiB
 */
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

Use JSDoc for the description, repeated `@tool`, `@resource` and `@network`
requests, and limits. Standard TypeScript accepts these annotations on a
standalone function. Parse the syntax tree and resolve types without loading
or executing the module. Treat unknown directives, ambiguous tool aliases,
missing dependencies and unsupported types as diagnostics at the source.
An editor form edits these same declarations so it cannot drift from the code.

Generate object-root JSON Schema from the interfaces, including nested
interfaces, arrays, literal enums, optional properties, nullability, property
descriptions and supported constraints such as `@minimum` and `@pattern`.
Omission and explicit null have different meanings. Reject types without a
faithful representation, including unconstrained `any`, functions and
recursive references outside the supported schema subset. Use the same
strict Ajv validation at every runtime boundary.

Generate `Context` from the declared bindings. In the example, the
`support/get-ticket` contract supplies the argument and return types of
`tools.getTicket`. Expose only bound names. Check the implementation against
those declarations and recheck callers when a contract changes. Keep the
source revision, dependencies and build artifact digests together.

### Evaluation

Compile ahead of time and evaluate the resulting JavaScript in a fresh
sandbox with a narrow JSON call bridge. Remove metadata from emitted code.
The guest receives validated input and generated functions that call the
supervisor. Keep provider credentials, host environment, unrestricted module
loading, raw sockets and process creation outside the guest.

Evaluate QuickJS compiled to WebAssembly behind the runtime interface.
Pi's Code Mode sandbox is one candidate for a feasibility test. Keep Pi
dependencies in `packages/runtime` and allow an independent TypeScript
backend. Keep optional model-written Code Mode scripts under the
invoking cell's grants. It cannot publish cells or change policy. Measure
CPU, memory, termination and cross-session isolation before choosing the
backend. A sandbox can run in a separate credential-free process on
the same host.

## 3. Inference runtime

Share the inference engine, credential refresh and model registry across
disposable sessions. Give each session a private conversation and only its
supervisor-supplied tools. The first adapter can reuse the Pi integration in
`packages/runtime`. Keep model selection, reasoning effort, provider retries,
context compaction and token reporting in this adapter.

Serialize validated input as task data. Advertise bound tools using their
descriptions and input schemas, forward calls to the supervisor and expose
validated replies to the model. Use the cell's output schema for the
[structured submission](#structured-output) protocol. That terminal operation
belongs to the runtime. It cannot invoke another cell. Stream progress
separately and carry model usage across attempts without changing the output.

An inference cell publishes the same contract. Its author can use an
instruction editor with explicit schemas. The on-disk format is open.
For example, `support/classify-message` takes a message string in an object
and returns an object with a `category` of `order`, `general` or `uncertain`.
Its instructions explain how to handle ambiguous language. It can consult
a read-only `support/look-up-policy` cell and has no binding to route a ticket.

For the MVP, the host supplies reviewed instructions directly. Later it
can load Git-versioned `SKILL.md` files and references read-only. Pin each
skill revision and expose only its own references. Keep task input distinct
from trusted instructions. Skill text cannot enable tools, execute bundled
scripts or grant filesystem access. Keep ambient Pi discovery disabled.

### Example execution

In the ticket example, a closed ticket needs no inference. For an open
ticket the classifier can call a TypeScript policy lookup. The parent checks
the order reference and chooses the queue. Only `route-if-open` can write.
It checks the ticket version and open state at the destination so a stale
recommendation cannot overwrite a later decision.

```text
route-ticket                    TypeScript
  get-ticket                    TypeScript -> ticket read
  classify-message              inference
    look-up-policy              TypeScript -> policy read
  route-if-open                 TypeScript -> conditional ticket write
```

The host creates one Pi runtime and reuses it across classifications. The
inference adapter starts a fresh conversation for each classification and
registers a local callback for the policy lookup. That function calls
`invocation.call`, so the same supervisor checks the binding, deadline,
arguments and result as for any other child. A policy credential stays in
the bound host operation. The model receives only the lookup result.

## Control plane and authoring

### Build and deployment

| Produced from source | Consumer |
| --- | --- |
| Manifest with description, runtime, schema references, requested capabilities and limits | Control plane and supervisor |
| Input and output JSON Schemas | SDK, validators, model tools, forms and fixtures |
| Generated TypeScript declarations and invocation stubs | Local IDE, browser editor, tests and callers |
| Compiled JavaScript or inference instructions and referenced assets | Runtime |

Deployment binds logical names to concrete revisions, resources, provider
profiles and policy. The manifest requests access. The operator determines
which grants can be issued and may lower limits. Fail deployment on missing
required grants or incompatible contracts. Store secret references outside
source and artifacts. Pin the resolved revisions for a run, including any
draft overrides, while allowing the supervisor to revoke access immediately.

### Web IDE, local editing and scratch cells

Use the same compiler, declarations and fixture runner in the browser, local
editor and CI. An embedded editor such as Monaco can show the available
cells, complete `@tool` references, explain permissions and update `Context`
as bindings change. A schema-driven form supplies sample input. Show source
diagnostics, the validated output and a trace of child calls, attempts,
timing and usage. The dependency graph describes what could run. The
execution tree shows what actually ran.

Start a scratch cell from an empty editor or a permitted execution result.
Attach tools, pin inputs, run, inspect and promote a useful experiment to a
named cell. A scratch cell has its own authority and never inherits a
production run's credentials. The IDE can propose a schema from sample data
for the author to review before compilation.

Keep autosaved drafts separate from published revisions. Every test run
takes a snapshot, so typing during a run cannot change its behavior.
Managed projects can publish an immutable revision directly and export to
Git. Git-backed projects use a branch and review process, with the merged
source authoritative for publication. A deployment selects a revision.
Rolling back a deployment changes future runs and preserves in-flight ones.

### Trying a workflow

For the ticket example, pin a ticket read, run the classifier live and mock
the write. Then pin the classification, edit the routing policy and rerun
without contacting a provider. Save the inputs, replies and expected calls
as a regression fixture. The supervisor applies test bindings throughout
the invocation tree, including calls made by nested agents.

| Binding | Behavior |
| --- | --- |
| Live / record | Call an authorized target. Record mode also captures an explicitly approved fixture |
| Pinned | Match the target revision, arguments and call occurrence to a captured result |
| Mock / stub | Supply a fixed response or a temporary sandboxed implementation |
| Fail / disabled | Simulate an error or reject unexpected use of a capability |
| Redirect | Bind a compatible alternate revision, including a draft |

Validate substitute outputs too. A missing fixture must fail a pinned call
without falling through to live execution. Default consequential operations
to disabled in experiments. Require explicit authorization to enable them.
Keep test overrides out of published deployments. Apply access controls,
redaction and retention to recorded data separately from operational metrics.

## What belongs in the platform

Prefer the smallest mechanism that provides the required behavior.

| Need | Mechanism | Examples |
| --- | --- | --- |
| Local control flow or data transformation | TypeScript | Branches, loops, `map`, `filter`, `Set`, `Promise.all` |
| Reusable pure computation | Tested library bundled at build time | CSV parsing, grouping, bounded parallel map |
| Coordination with execution state | Supervisor operation | Cancellation, progress, controlled clock, durable wait |
| External authority | Scoped resource binding | HTTP client, table, storage prefix, approved SQL operation |
| Reusable operation with its own contract | Cell | Send a Slack message, classify text, look up an order |
| Starting work | Trigger bound to a cell revision | Manual run, cron, webhook, event or poll |

Do not schedule a separate job for every filter or join. Ordinary promises
can coordinate independent calls within one invocation. The supervisor
still enforces admission limits. A promise alone provides no checkpoint.

Build a small catalog of ordinary, inspectable cells over trusted resource
adapters. A Slack cell can post to an approved channel without seeing the
bot token. An HTTP adapter can attach credentials and enforce destination
policy. Share these bindings with command tools. Avoid giving the guest
a general secret reader. Keep domain policy in application cells.

An automation server can provide typed data tables with a browser editor,
generated row types and scoped read or write operations. Separate durable
business state from disposable conversations, fixtures and execution history.
Persist notes or evaluation timestamps explicitly rather than relying on
session memory. A polling cell can implement a source-specific cursor or
lease protocol. A trigger supplies the identity and validated input for a
new run. Deduplication and acknowledgements depend on the source contract.

## Determinism and recovery

Allow a host to run entirely in memory. For durable workflows, evaluate an
existing orchestration backend behind a host adapter before building a
scheduler or journal. Keep its persistence requirements out of both runtimes.

Pin code, runtime and binding revisions. Use a supervisor-provided clock,
randomness and timers in replayable code. Disable or virtualize ambient
sources of nondeterminism. Record completed calls, including inference,
along with their validated outcomes and stable call identities. Preserve
ordering where concurrent completions affect control flow. Replaying a
matching call returns its recorded result without spending tokens or
repeating a write. Stop on a mismatch. If scratch state affects replay,
restore it from a checkpoint or reconstruct it from recorded operations.

An interrupted write may have reached its destination before the journal
recorded success. Use an idempotency key or check the destination before
retrying. For example, reconcile the ticket version and routing action
before repeating `route-if-open`. Report an unknown outcome when the host
cannot establish what happened. Never promise exactly-once external effects.

## Implementation sequence and acceptance

1. Exercise the embedded engine in a CLI and a long-lived application with
   a fake runtime, in-memory tools and no provider or database.
2. Implement the TypeScript compiler and sandbox and adapt the existing
   inference runtime independently. Prove they compose through one interface.
3. Run the ticket example on one host with a scripted provider, fixture
   reads and a simulated write. Require no worker endpoint, gateway, database
   or browser. This is the MVP acceptance boundary.

The IDE, publication, triggers, persistent tables and durable execution
can follow independently. Their acceptance tests are listed separately.

| Test | Required observation |
| --- | --- |
| Embedding | Execute the same artifact from a CLI and a server. Closing one engine leaves the other engine and borrowed clients usable |
| Replaceability | Swap a runtime or tool behind its contract without recompiling callers. Reject an incompatible schema or unsupported artifact before execution |
| Compiler | Extract interfaces and annotations without executing module code. Reject unsupported types and unbound tool references during the build |
| Composition | Exercise all four runtime pairings. A TypeScript → inference → TypeScript run validates every hop and reports child usage once |
| Same host | Run the ticket fixture with no listening sockets. Verify the policy call reaches the supervisor and a saturated runtime rejects a nested call promptly |
| Authority | The classifier cannot route tickets, impersonate another session or grant itself new tools. A legitimate scoped writer can act |
| Sandbox | An isolated TypeScript cell has no ambient filesystem, process, credential or network access |
| Lifecycle | Exhaust a shared budget with concurrent children, cancel during a nested call and verify disposal, capacity recovery and rejection of late results |

### Later host features

| Test | Required observation |
| --- | --- |
| Experimentation | Rerun pinned reads and mock writes through nested calls. Assert zero external effects and fail on a fixture mismatch |
| Publication | Edit a draft and deploy another revision during a run. Its code, tools, schemas and skills remain pinned |
| Recovery | Interrupt after classification and during a write. Reuse the recorded decision and reconcile the write before retrying |
| Evaluation | Score live model decisions against reviewed cases separately from deterministic fixture tests and contract validation |

## Trust boundary

The embedding application supplies trusted model choices, instructions,
tool definitions, executable callbacks, schemas and limits. Treat schemas
as code, including string patterns. Selecting a tool or schema from task
data must resolve to a reviewed binding.

Treat each task prompt and its input, tool results, model-generated arguments
and submitted values as potentially untrusted data. Never use them to define
schemas or grant permissions. Validate tool arguments and structured results
against the configured schemas. The host must authorize each action.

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
