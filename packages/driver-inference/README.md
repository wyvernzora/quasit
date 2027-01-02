# @quasit/driver-inference

`createInferenceDriver` returns the task driver for manifests whose `driver` is `inference`. It runs
each task's reviewed prompt through Pi in the host's Node.js process. Pi stays inside this package.
The engine and the other drivers never import it.

## Register the driver

Register the driver under `inference` in the [engine](../core/README.md). This example runs a `classify-message` task,
whose `instructions` and `manifest` are those of [the task format](#task-format) below.

```ts
import { createEngine, inMemoryCatalog } from '@quasit/core';
import { createInferenceDriver, inferenceTask } from '@quasit/driver-inference';

const inference = await createInferenceDriver({ models: ['openai/gpt-4.1'] });
const artifact = inferenceTask.prepare({ model: 'openai/gpt-4.1' })(instructions);
const tasks = inMemoryCatalog([{ revision: '1', manifest, artifact }]);
const engine = createEngine({ tasks, drivers: { inference } });
try {
  const { output } = await engine.invoke('classify-message', {
    message: 'Where is my order?',
  });
  console.log(output);
} finally {
  await engine.close();
}
```

Set `OPENAI_API_KEY` for this example, or use [Codex OAuth](#openai-codex-oauth) with the matching
model ID. A model request uses the provider account's quota.

`models` lists the exact `provider/model` IDs supported by Pi that tasks may use. The driver checks
model configuration and credential availability at startup and fails with `codes.unavailable` for a
model without credentials. Provider access is checked during inference. A task whose model is not in
`models` fails with `codes.unavailable`. An empty list fails with `codes.invalid`.

Omit `models` when the tasks are not known at startup, as in a long-lived host. A task may then name
any model Pi knows or [a provider with a key](#providers-with-a-key) has, and the driver checks nothing at
startup. A run whose model is unknown fails with `codes.unavailable`. A run whose model has no credentials fails with `codes.provider` before any
request is sent. Either failure ends only that run. The other options are `authPath` for
[provider sign-in](#openai-codex-oauth) and `maxSessions`, `idleMs` and `limits` for the
[limits](#limits-and-metrics).

The engine owns the registered driver and closes it when the engine closes. Closing stops new
sessions, cancels active turns and waits for session cleanup and credential writes. A provider that
ignores cancellation can delay shutdown.

## Task format

`inferenceTask` prepares a task of its options and its source. The source is the prompt, reviewed instructions in
Markdown such as “Return the orders queue for order questions and general otherwise”. The manifest of the example is:

```ts
const manifest = {
  name: 'classify-message',
  description: 'Classify the message by topic',
  driver: 'inference',
  input: {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
    additionalProperties: false,
  },
  output: {
    type: 'object',
    properties: { queue: { type: 'string', enum: ['orders', 'general'] } },
    required: ['queue'],
    additionalProperties: false,
  },
};
```

| Option            | Meaning                                                               |
| ----------------- | --------------------------------------------------------------------- |
| `model`           | A `provider/model` ID                                                 |
| `reasoningEffort` | Optional. `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max` |

`inferenceTask` checks the settings and prepares a version 1 payload of
`{ instructions: string, model: string, reasoningEffort?: string }`. Markdown is preserved verbatim.
Supported reasoning levels depend on the model. A level the model does not support fails the
invocation with `codes.unavailable`.

The driver reads the model, instructions and reasoning level from that payload and uses the
manifest's output schema for the submission. Each invocation gets a fresh conversation. The driver
sends validated input as a JSON user message, keeps instructions in the system prompt and requires a
validated `submit_response`. Only [granted aliases](../core/README.md#tool-grants) are advertised
alongside that terminal tool.

## Failed calls

A failed call does not end the task. While the task is still running, the model receives an error
result for that call and may call other tools or submit. The result holds the text the tool
reported with a [`ToolError`](../core/README.md#tool-errors), or else one line with the call's
failure code, such as `Tool failed (timeout). Its outcome may be unknown.` A failed child task
therefore gives only its code. No other text from the failure reaches the model. The `tool` update
still reports the call as `failed`. A direct `run` or session follows the same rule for its host
tools: a `ToolError` gives the model its text, and any other throw the line with `tool`.

The task's own end still ends it. If its timeout passes, it is cancelled or the engine's budget for
it runs out while a call runs, the task fails with that failure and the model gets no further turn.
A call the engine refuses with `limit` because the call depth or the tool-call budget is spent,
while the task is still running, is an ordinary failed call. A model that keeps calling a failing
tool stops at `maxTurns`, 10,000 by default, and the task fails with `limit`, unless the driver's
`maxToolCalls` or `maxOutputBytes`, which counts each tool result, or the engine's `maxToolCalls`,
`maxModelRequests` or `maxBytes` stops it first.

After an approval request, the driver skips later calls in the same answer and tells the model that
it can call again, whatever the person decides. This holds only for tools marked `asksPerson`, so an
approval inside of another task does not stop later calls.

## Events and token usage

Use the `onEvent` option of `invoke` for provisional text, retry reasons and incremental token
usage. Each dispatched attempt contributes once, including failed requests and compaction. If Pi
omits any of the five main counts, the event has `complete: false` and includes only the counts Pi
supplied. Pi sometimes supplies zeros even when a provider omits usage. Those zeros count as
reported values, so a complete event can contain all zeros. A denied reservation contributes no
usage. Progress may contain sensitive data.

`invocation.reserveModelRequest()` runs before each Pi provider call, including agent and summary
retries. Calls made through the engine request zero internal retries from providers. Codex uses SSE
to prevent a WebSocket failure from triggering a second dispatch under one reservation. Other
providers may perform transport retries that Pi does not expose.

Shared limits across the invocation tree belong to the engine. The driver uses the invocation handle
to reserve requests, report usage, dispatch granted calls and honor cancellation. The engine adds the
reports up for each invocation and run, as described in
[Inspect a run](../core/README.md#run-history).

A session makes its calls one at a time, so when a run is
[evaluated against a journal](../core/README.md#evaluating-a-run-against-a-journal) the driver
reports `invocation.drained` right after it issues each one. A served run has nothing to report to.

`TokenUsage` from `@quasit/core` has the harness's token categories.

- `input` counts uncached input. Add `cacheRead` and `cacheWrite` for the full input count used by
  the driver's `stats()` counters. `cacheWrite1h` is part of `cacheWrite`.
- `output` includes `reasoning` and `imageOutput` when the provider reports those breakdowns.
- `totalTokens` sums the harness's reported totals directly. Adding the breakdowns again would
  double-count tokens.

## Recorded answers

A host that must not act on an answer before it is stored passes a `ModelRecorder` as `recorder`, beside the
other members of the invocation, in a wrapper of the driver's `open`. Without one nothing changes.

The driver then asks `recorder.record(request, send)` for every request of the session, one at a time:
turns, corrections, retries and summaries. `request` is JSON data, and two requests that ask the model the
same are deeply equal. `request.attempt` counts them from zero over the whole invocation. The recorder
resolves with the saved answer, or calls `send` once and resolves with its answer once that is saved. Until
then Pi has nothing of the answer: no text, no tool call and no usage.

- **A saved answer** reads no credentials, reserves no request, opens no stream and reports no `usage` event.
  Who counts a run's requests and tokens has to count those of a saved answer itself.
- **What a request used** is told to the function that the recorder can pass to `send` as `onTokens`: its total tokens, or
  the sum of their parts if that is more, as the run's own limit counts them. It hears it once, also when the
  answer is then refused because the run was stopped, and nothing when that is not wholly known: after an error
  of the provider, or when all counts are zero, which is what Pi has for a provider that told none.
- **A rejection**, such as for a request that differs from the saved one, ends the task with that error. The
  model never sees it, no tool fails with it and nothing is asked again.
- **A request that could not be sent**, such as for want of credentials, has no answer. The task ends with a
  `provider` failure and nothing is tried again, while without a recorder Pi retries some of these.
- **`bounds`** limit the bytes of an answer. One that passes them ends the task too, with `limit`.
- **An answer is private**. It is one of three:
  - `{ response, failure? }`, a whole answer. With `failure` it is an error of the provider, which is given by its
    `category`, whether it is an `overflow` of the model's context and whether it is `retryable`, and never by the
    provider's own text.
  - `{ unsent: "connection" }`, a request of which no byte was sent.
  - `{ lost: true }`, a request that was sent and whose answer broke off. Nothing else is kept of it, Pi gets none
    of it, and its `usage` event is not `complete`.

`conversationMessage` gives a message of a recorded request, or a recorded `response`, the form that the
[run history](../core/README.md#run-history) has of it: without reasoning, signatures or provider fields.

The recorder can pass a `transport` to `send`, a `fetch` of its own by which Pi then sends the request, once its
credentials are read, and an `end` that says what became of it. Only with one are the last two answers told from an
error of the provider, and Pi asks again after both as after such an error that is `retryable`: in a request of its
own, no more often than it retries otherwise. A `transport` must refuse a second `fetch`, since some of Pi's adapters
send again within one request. If it refuses the first, the task ends with that refusal. Pi's adapter for Amazon
Bedrock takes no `fetch`, so a request to it fails.

## Providers with a key

`setProviders` gives the driver keys while it runs. Its list is all there are: what an earlier list had and this one
has not is taken out.

```ts
await inference.setProviders([
  { id: 'openai', key: openaiKey },
  {
    id: 'litellm',
    key: litellmKey,
    address: 'http://litellm.internal:4000/v1',
    models: [{ id: 'team/gpt-x', contextTokens: 128_000, outputTokens: 16_000, reasoning: false }],
  },
]);
```

- **One that Pi knows** has an ID and a key. It is `openai`, `anthropic`, `google`, `openrouter`, `mistral`, `groq`,
  `deepseek` or `xai`. The key wins over one that is stored at `authPath` or in the environment, and once it is taken out
  these are used again.
- **One of your own** has an address and models too. There the chat completions of OpenAI are spoken, as LiteLLM, Ollama
  and vLLM do. A task names its model as `litellm/team/gpt-x`. Its ID can be none that Pi uses, and `openai-codex` is
  taken by the [sign-in](#openai-codex-oauth). The costs of its models count as zero.

With `key: null` nothing is sent for a provider of that ID, whatever is stored or in the environment. Any ID can have it.

A list with an ID that cannot be taken or an empty key fails with `codes.invalid` and changes nothing. IDs and addresses
are not checked beyond that.

Keys are kept in memory alone and sent as they are written: no variable is looked up and no command is run. One of your
own gets only its own key, which is read together with the address at each request. So a session that is open goes on
with the new pair, and sends nothing more once the provider is taken out. A request that is being sent by then is
completed. If `authPath` has a sign-in under the same ID, or its file is damaged, nothing is sent to an address of your
own.

`OPENAI_ORG_ID` and `OPENAI_PROJECT_ID` of the process are not sent to an address of your own.
**`OPENAI_CUSTOM_HEADERS` is**, as the OpenAI library adds it to each request, and an `Authorization` in it takes the
place of the key. Do not put a secret there. Nor set `OPENAI_LOG` to `debug`: the library then writes what a provider
answers to the log, and an answer can quote the key.

## OpenAI Codex OAuth

With `authPath`, the driver can sign in itself, and it runs with the new credential at once. The path
must be absolute and its directory writable. `providers` lists what one can sign in to, which is
`openai-codex` today. The `signIn` of each has four functions:

- `begin(onEnded)` asks the provider for a code and answers the code, the address to enter it at and
  when it ends. It fails with `codes.unavailable` if there is none within 20 seconds. The person enters
  the code on any machine. Then Pi stores the credential, and `onEnded` hears once what came of it.
- `status()` says in `state` whether a credential is stored, and in `attempt` until when the newest
  sign-in is under way or what came of it. It never has the code, and it asks nothing of the provider:
  only a request shows whether a credential is still good.
- `stop()` ends the sign-in that is under way.
- `signOut()` ends it too, and removes the credential.

One sign-in of a provider is under way at a time, in the memory of the process. Another `begin` ends it,
and so does `close` of the driver. Nothing of it is stored after that. A credential that is there serves
until the next one is complete.

| What came of it | Meaning                                                                         |
| --------------- | ------------------------------------------------------------------------------- |
| `signed_in`     | The credential is stored.                                                       |
| `expired`       | It was not finished in the time of the code, less a second.                     |
| `stopped`       | It was ended here.                                                              |
| `unavailable`   | The provider refused, did not answer or has no sign-in with a code.             |
| `unstored`      | The file could not be read or written. The credential before it is still there. |

The `state` is `signed_in`, `signed_out`, or one of two where it is not known:

- `damaged`: what the file has for the provider is no credential, or the file is no JSON object. A sign-in that is
  complete replaces it, and a refresh does not. Of other providers all is kept, but nothing if the file is no JSON
  object, in which case `signOut()` fails.
- `unreadable`: the file could not be read, by its permissions for one. No sign-in replaces it.

Each change writes a new file with mode `0600` beside the old one, `auth.json.tmp`, and puts it in its place, so one
that fails leaves the old file whole. For that, mount the directory and not the file alone, and do not make the
path a symbolic link, which would be replaced too. Nothing locks the file: **only one process may use it at a
time**. An API key in it is taken literally: no command is run and no variable looked up, as the Pi CLI would.

Pi tells a refusal from an outage only by a text that can quote the provider, which is passed on to nobody.

Without `authPath` a credential would be lost with the process, so the providers have no `signIn`.

The bundled Pi CLI can make the file too. From the repository root after building, use it with the
intended account, in a dedicated directory outside the checkout. Skip login if you already have a
writable Pi credential store and pass its absolute path as `authPath` to `createInferenceDriver`.

```sh
auth_dir="$HOME/.config/quasit"
mkdir -p -m 700 "$auth_dir"
pi_ai="$PWD/packages/driver-inference/node_modules/.bin/pi-ai"
(cd "$auth_dir" && "$pi_ai" login openai-codex)
export QUASIT_AUTH_PATH="$auth_dir/auth.json"
```

Pi refreshes expiring credentials on demand. Keep the parent directory writable for
token rotation. Each new session starts with an empty
conversation, including after a restart.

Pass `authPath: process.env.QUASIT_AUTH_PATH` when creating the driver. Before signing in again with the CLI,
close every driver using this file so pending refreshes finish before the CLI replaces credentials.

### Optional account smoke test

This command uses the signed-in account's quota and may update its credentials. Choose an exact model
ID available to your account and a supported reasoning level. The script sends one short prompt in
the current process.

```sh
node packages/driver-inference/test/codex-smoke.mjs openai-codex/gpt-6-astra low
```

Expect `Codex smoke test passed` with the selected model and level. Run it again to check that a
fresh process can reuse the store. Normal tests use simulated provider responses and temporary
credentials. They never run this command.

## Limits and metrics

Each driver defaults to eight sessions and five minutes of idle time. Configure `maxSessions`,
`idleMs` and `limits` in `createInferenceDriver`. `setMaxSessions` changes the cap while the driver
runs, or restores the default without a value. It closes no session: past a lowered cap, requests
wait until enough sessions have ended, and a raised cap admits waiting requests at once. Each task
invocation holds one session until it is disposed. Opening, active and idle sessions count toward capacity. A request at capacity waits,
first in, first out across every caller of the driver, and holds no session meanwhile. A task
invocation's waiting time comes out of its caller's deadline and of its own timeout, which starts
again once the session opens. A waiter fails as soon as its invocation or its `run` signal stops,
and every waiter fails with `codes.closed` when the driver closes. A `createSession` call has no
signal and waits until a session frees. Tasks that call inference tasks can fill the pool with
parents waiting on their children, and then each of them waits until a deadline frees a session,
at worst its own. Cancellation
propagates to Pi and the engine waits for session cleanup before releasing capacity.

The limits apply to each invocation's prompt, independently of the engine's shared
[run budgets](../core/README.md#run-budgets-and-cancellation). For example, `maxOutputBytes` bounds
one prompt’s buffered content and stays independent of the engine’s shared byte budget.

| Limit            | Default                |
| ---------------- | ---------------------- |
| `timeoutMs`      | 1,800,000 (30 minutes) |
| `maxTurns`       | 10,000                 |
| `maxToolCalls`   | 100,000                |
| `maxCorrections` | 2                      |
| `maxOutputBytes` | 16,777,216 (16 MiB)    |

`inferenceLimits` exports these defaults as a frozen object, for a host that derives its own ceilings
from them. Each limit can be set up to 2,147,483,647. The session keeps the content `maxOutputBytes`
counts in memory until the task invocation is disposed, so the pool can hold up to `maxSessions`
times that much.

Retries and compaction share the prompt deadline. Assistant content, tool results and summaries
count toward the byte budget. Use the driver's `stats()` for a snapshot of session counts, including
the `waiting` requests, outcomes, retries, usage and provider authentication failures. The host owns
metrics export.

Tool inputs and structured results use [a strict draft-07 subset](../core/src/schema/compile.ts) with
object roots, at most 32 KiB per schema and 12 nested levels. It supports typed properties, required
fields, additional properties, arrays with a single item schema, enums, constants, numeric and size
bounds, and [string patterns](#string-patterns). References, defaults and combinators are rejected. A
tool declared with `schemaTier: "foreign"` instead uses
[full JSON Schema](../../docs/DESIGN.md#schema-validation), for schemas published by a third-party
server. The same size and depth caps apply. References must be JSON Pointers into the same document
and cannot expand past a fixed bound. Recursive references, `$id`, dynamic references, keywords
outside the dialect other than those that begin with `x-`, and `uniqueItems` over items without a
single scalar type are rejected. These
caps guard against accidents and are not a defence against a hostile server: a server-supplied
`pattern` runs in the backtracking regular-expression engine, the validator's bookkeeping for a
failing value can grow with the square of its size, and the bound on references counts subschemas,
not what each costs to check, all on the event loop, where no deadline can interrupt them. A
connection's server can therefore stall the engine or exhaust its memory. Choosing the connection is
the trusted act. A task's output schema and the schema of a structured submission always use the
strict subset. Tool names must be unique and `submit_response` is reserved.

The [pinned Pi patch](patches/pi-ai-strict-arguments.patch) requires complete tool arguments to
parse as JSON before schema validation. Pi otherwise repairs invalid escapes and accepts blank input
as an empty object. Recheck the parser tests when upgrading Pi.

Pi uses in-memory settings and sessions with ambient project resources disabled. Provider-side
retention and anything recorded by the host are separate.

### String patterns

Ajv applies `pattern` to strings using
[ECMAScript regular expressions in Unicode mode](https://ajv.js.org/json-schema.html#pattern). A
match anywhere in the string is enough. Use anchors to match the entire value. For example,
`{ "type": "string", "pattern": "^(?:item|order)-[0-9]+$" }` accepts `item-007` and `order-42`.

## Task data

Treat task input, model arguments, tool replies and final answers as potentially untrusted data. Keep
schema patterns and tool grants independent of task data. Validate consequential decisions
separately.
