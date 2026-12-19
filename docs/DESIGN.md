# Quasit design

**Design draft** · See the [README](../README.md) for the current implementation.

## The problem

An application that runs unattended agent jobs needs to know when a job is
finished, what it returned and which state survives it. A single job may span
several model requests and tool calls. The model can stream explanations,
retry a request or ask the client to perform an action before it produces a
final answer.

A worker can serve many jobs with the same provider credentials. Each job
needs an isolated conversation that the worker can discard on completion,
cancellation or disconnect. Retaining every conversation for the lifetime of
the worker makes storage grow with the number of jobs.

A person following a run may want every progress update. A program needs a
single result it can validate and consume. Concatenating streamed text mixes
the final answer with explanations and earlier failed attempts.

Three requirements follow.

1. **Session isolation.** A one-shot run owns a disposable conversation. The
   worker releases it even if the client disappears. Clients can explicitly
   retain context across several prompts in one session.
2. **A typed outcome.** Each prompt returns a final text answer, a validated
   structured value or an error. Only a successful submission can produce a
   structured result.
3. **Bounded execution.** The worker enforces limits on time, model requests,
   tool calls and output. The client decides which actions a tool may perform.
   A cancelled request can leave an external action's outcome unknown.

## Architecture

The standalone worker serves multiple clients over bidirectional RPC. A client
can be an application or a workflow adapter. Both use the same public SDK.

```text
 Application          Workflow adapter
      |                       |
      +--- TypeScript SDK ----+
                  |
           authenticated RPC
                  |
           Quasit worker
           /           \
      session A     session B     disposable context
           \           /
           Pi runtime
                |
        provider credentials     shared across sessions
```

The client supplies the prompt, optional tool declarations and optional result
schema. The worker drives inference and requests tool execution over the same
connection. The client keeps the tool implementations and their credentials
local. Other languages can implement the wire contract without importing Pi.

| Component | Responsibilities |
| --- | --- |
| `packages/protocol` | Versioned wire schemas, method names, events, error codes and compatibility fixtures |
| `packages/client` | Connection, discovery, callback dispatch, cancellation and result delivery |
| `packages/runtime` | Pi session configuration, tool bindings, output validation and execution limits |
| `packages/worker` | RPC server, caller identity, admission, session ownership and metrics |
| `integrations/n8n` | Credentials, node UI, item processing, connected tools and output parsers |

Keep Pi dependencies inside the runtime. An adapter such as n8n
should be able to implement its full feature set through the public SDK.

### Priority requirements

- **Metrics export.** Expose worker metrics to an external monitoring system.
  Include active sessions, run outcomes, latency, token usage, retries and
  cleanup failures. Keep prompts, tool payloads, credentials and per-run
  identifiers out of metrics.
- **Token counts in n8n.** Report input, output and total token counts for each
  workflow item through the public SDK. Count usage across model calls for
  that item, including retries and compaction when the provider reports usage.
  Keep usage metadata separate from the model's validated output.

## Running a job

Use `client.run()` when each job is independent. It creates a session, runs one
prompt and attempts cleanup on every exit path. Use `client.createSession()`
for follow-up questions that need previous context. Close that session in a
`finally` block. A session accepts one prompt at a time. Independent sessions
can run concurrently over one connection.

For example, an application can ask for a classification and use a closed set
of categories to decide what to do next. The application selects a worker and
model through discovery.

```ts
const result = await client.run({
  worker: worker.id,
  model: model.id,
  prompt: 'Classify the message "When will my order arrive?"',
  outputSchema: {
    type: "object",
    properties: {
      category: { type: "string", enum: ["question", "request", "other"] }
    },
    required: ["category"],
    additionalProperties: false
  }
});
```

The worker checks that the requested model and reasoning level are available.
The client can lower the worker's limits for this session. Tool callbacks stay
on the client, which sends only their names, descriptions and argument schemas.

### Wire contract

Use bidirectional JSON-RPC 2.0 with one UTF-8 JSON message per line. Bound frame
sizes and pending requests. Authenticate the caller before exposing worker
capabilities. Require TLS outside loopback.

| Method | Direction | Contract |
| --- | --- | --- |
| `initialize` | Client → worker | Negotiate protocol version and capabilities |
| `workers/list`, `workers/describe` | Client → worker | Discover permitted targets and limits. A standalone worker advertises itself |
| `models/list` | Client → worker | List models and reasoning levels for a target without creating a session |
| `session/new` | Client → worker | Bind target, model, instructions, tool descriptors, limits and opaque correlation metadata. Return an opaque session ID |
| `session/prompt` | Client → worker | Start one turn with a prompt and optional output schema. Resolve once with a result or error |
| `session/update` | Worker → client | Stream progress, tool status and usage, keyed by session and turn |
| `tools/call` | Worker → client | Invoke a tool by session, turn, call ID, name and arguments |
| `session/cancel`, `session/close` | Client → worker | Cancel the active turn or dispose the session. Repeated cleanup is safe |

Bind each session to its authenticated caller and connection. A session ID,
workflow ID or tool name alone grants no access. Route callbacks only to the
owner of that session. Reject unknown, expired and cross-session calls. Discard
late replies after cancellation. A callback timeout can leave the outcome of a
mutation unknown. Never automatically replay such a call on reconnect.

## Trust boundary

The worker operator trusts clients with a worker token to supply workflow
configuration. The workflow author decides which worker, model, instructions,
tools, input schemas and output schema a job uses. Treat schemas as code,
including patterns and definitions supplied by connected parsers or MCP
servers. Delegating tool discovery to a server extends that trust to the
server's definitions.

Treat each task prompt and its input, tool results, model-generated arguments
and submitted values as potentially untrusted data. Never use them to define
schemas or grant permissions. Validate tool arguments and structured results
against the configured schemas. The client must separately authorize each
action.

We accept the risk of regular expression denial of service (ReDoS) from a
trusted author's pattern applied to untrusted data. Ajv uses native ECMAScript
matching. Schema size and depth limits remain in force, but matching has no
linear-time guarantee. A synchronous match can delay timers and other sessions
on the same worker. Revisit this assumption before accepting schemas from
untrusted authors or sharing a worker across independent trust domains.

## Structured output

A turn without an output schema returns a text result from the final assistant
answer. A turn with a schema returns only a validated value. Represent those
outcomes as distinct result types. Keep assistant progress separate in both modes.

1. Validate the supplied JSON Schema before inference. Reject unsupported schema
   features explicitly. Start with object roots and bounded, local schemas.
   Reserve the name `submit_response` and reject conflicting tool definitions.
2. Register a turn-local runtime tool named `submit_response`. Use the supplied
   schema for its arguments. Instruct the model to invoke it alone as its final
   action. No client callback is needed.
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
triggers feedback. If the next submission is valid, the client receives only
the result envelope.

```json
{
  "type": "structured",
  "output": { "category": "question" }
}
```

Validation guarantees shape. A schema can still admit mistaken conclusions or
narration inside a free-form string. Use narrow enums and dedicated fields for
machine decisions. Apply independent policy checks before consequential actions.

## Worker implementation

Use the [Pi Coding Agent SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md)
for automatic compaction, context overflow recovery and bounded transient
retries. Pi Agent Core offers the lower-level loop and hooks. Building on it
directly would leave more of those policies to Quasit. Keep the SDK's session
management and supply our own tools and instructions.

- Create one Pi session per Quasit session with `SessionManager.inMemory()`,
  in-memory settings, `noTools: "builtin"` and a controlled resource loader.
  Disable ambient extensions, repository instructions, skills, prompt templates
  and MCP discovery. Supply a task-appropriate system prompt.
- Share provider configuration and credential refresh within a worker. Persist
  only the provider state required to sign in after a restart. Keep credentials
  out of tool arguments, session metadata and telemetry.
- Register only the client tools for this session and the runtime submission
  tool for structured turns. With neither, the model has zero tools. Start
  with sequential tool dispatch within each session. Preserve concurrency
  between sessions.
- Enforce worker limits on active sessions, idle lifetime, elapsed time, model
  turns, tool calls and buffered output. A client can request tighter limits.
  Inference retries and compaction consume the same deadline.
- On cancellation, deadline, disconnect or expiry, stop admitting calls, abort
  active inference, notify the client of cancellation where possible and release
  pending requests, listeners and scratch space. Cancelling a callback cannot
  undo an external action. On worker loss, fail the run and report uncertainty.
- Record counts, latency, usage, retry reasons, validation failures and cleanup
  outcomes. Exclude raw prompts, model output, tool payloads and secrets from
  default logs. Client execution history and provider retention are separate
  from worker retention.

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

## Workflow adapters

An adapter maps workflow inputs, tools and output schemas to the public SDK.
Use one fresh run per independent input. Preserve the association between
each input and its result or error. Keep model credentials on the worker.

### Planned n8n adapter

Treat static node settings and reviewed parser schemas in the n8n editor as
configuration. An expression is part of the workflow definition, but values
it reads from an item, chat or webhook are task data. A rendered prompt can
contain those values. Keep schema fields static or select among predefined
schemas by an allowlisted key. Never interpolate item values into a pattern.

An n8n credential holds the Quasit endpoint and caller authentication. The
node discovers workers, then models and reasoning levels for the selected
worker. It processes items sequentially and preserves item pairing, prompt
selection, timeout settings, connected tools and per-item `continueOnFail`
behavior.

Translate an explicit schema or a compatible connected parser into
`outputSchema`. Apply any parser-specific transformations after validation.
If the parser cannot expose a faithful schema, explain the limitation before
starting the job. A structured request must never silently degrade to text.

## Future deployment options

A router could serve the same discovery and session protocol as a standalone
worker. It would filter available workers by caller, pin each session to one
worker and route updates and tool calls back to the originating client.

A fresh conversation isolates context. Process isolation and authorization
require separate controls. A shared credential identifies its holder but
cannot establish which end user initiated an operation. Before exposing a
privileged worker, define how it verifies identity, delegated authority and
access to tools. Treat client-supplied identifiers as correlation data only.

An operator could also provide temporary workers for jobs that need an
isolated execution environment. The operator controls the image, identity,
network, storage and resource limits. Provisioning must handle orphaned jobs
and revoke temporary access when a worker exits or fails.

## Acceptance tests for the first release

| Test | Required observation |
| --- | --- |
| Standalone discovery | Model and worker lookups create no sessions. An application completes a run through the public SDK |
| Concurrent callbacks | A and B use identically named tools with different results. Close A, open C and prove B still reaches only its own tool |
| Empty toolset | A plain turn with no client tools exposes no tools, even in a directory containing project extensions |
| Structured correction | Narration, malformed arguments, wrong types, extra fields and a missing submission never escape as success. A valid retry returns exactly the submitted value |
| Terminal behavior | Reject mixed batches before side effects. A valid submission ends without another model call. Exhaustion returns a typed failure |
| Cancellation | Disconnect during inference and during a tool call. Reject late replies, release capacity and avoid duplicate effects |
| Metrics export | An external collector observes active sessions and the expected changes in counters and latency after successful, failed and cancelled runs |
| n8n token counts | Run two items with known token usage, including a retry on one item. Verify each item's counts independently and confirm the structured output is unchanged |
| Retention | Run thousands of sessions including failures. Check that active counts return to zero, memory stabilizes and transcript storage does not grow |
| Credential lifetime | Restart the worker and verify that persistent credentials remain usable without restoring any conversation |
| Adapter behavior | Process a batch with a failing item and check item pairing, parser output and per-item errors |

Before freezing v1, document the supported schema subset, protocol limits,
authentication requirements and error behavior. Verify the defaults against
the concurrency, cancellation and retention tests.
