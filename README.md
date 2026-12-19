# Quasit

Quasit runs unattended agent jobs. A TypeScript client supplies a prompt, optional tools and an optional result schema. A standalone worker runs Pi in memory. Tools execute on the client, and only a validated `submit_response` call can complete a structured job.

This initial version includes the [client](packages/client), [protocol](packages/protocol), [Pi runtime](packages/runtime) and [worker](packages/worker). The [n8n integration](integrations/n8n) runs text and structured prompts with optional [connected tools](integrations/n8n/README.md) in isolated sessions. The [design draft](docs/DESIGN.md) describes routing and ephemeral workers.

See [container images](docs/images.md) for the standalone worker, n8n extension installer, packaged smoke test and release tags.

## Start a worker

Use Node.js 24 and Corepack from the repository root. Corepack selects the pinned pnpm version. Install scripts are disabled.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run build
```

Set a random `QUASIT_TOKEN` shared by worker and client. Non-loopback workers require at least 32 characters. Generate a token with `openssl rand -hex 32`. Give provider credentials only to the worker process. For example, with `OPENAI_API_KEY` already set in the worker environment, choose an available model and start the worker.

```sh
export QUASIT_MODELS=openai/gpt-4.1
corepack pnpm start
```

The worker checks the configured IDs and credential availability at startup. The provider determines account access at inference time. Use Pi's exact `provider/model` IDs, including the `openai-codex/` prefix for that provider.

| Variable                            | Purpose                                                                                                                                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QUASIT_TOKEN`                      | Required bearer secret. All holders have access to the same worker and its configured models.                                                                                           |
| `QUASIT_MODELS`                     | Required comma-separated allowlist of Pi model IDs.                                                                                                                                     |
| `QUASIT_AUTH_PATH`                  | Optional path to a trusted, writable Pi `auth.json` for persistent credentials and refresh. Without it the credential store is in memory and Pi can use provider environment variables. |
| `QUASIT_WORKER`                     | Worker ID, default `general`.                                                                                                                                                           |
| `QUASIT_HOST`, `QUASIT_PORT`        | Default `127.0.0.1` and `7421`.                                                                                                                                                         |
| `QUASIT_TLS_CERT`, `QUASIT_TLS_KEY` | PEM certificate chain and private key paths. Set both for TLS.                                                                                                                          |

Plain TCP is restricted to `127.0.0.1` and `::1`. For a remote worker, set both TLS paths and pass `tls: {}` with the certificate's hostname to the client. For a private CA, pass `tls: { ca }` with the CA PEM. Keep credentials and keys outside the checkout. Rotate the shared token by restarting the worker and reconnecting clients.

## n8n discovery

Quasit connects directly over TCP or TLS. Only trusted credential editors should set the worker host and port. Keep both independent of workflow input data.

Create a **Quasit API** credential with the worker host, port (default `7421`) and the value of `QUASIT_TOKEN`. Keep model provider credentials on the worker. Enable **Use TLS** unless connecting to `127.0.0.1` or `::1` from n8n. Leave **TLS Server Name** blank to verify the host, or enter the DNS name on the certificate. Leave **CA Certificate** blank for default trust or paste the private issuer's PEM certificate.

Testing the credential authenticates and lists workers. An empty list still confirms the connection. Each lookup closes its own connection without opening a session, running a tool or calling a model.

In the **Quasit** node, select a **Worker** and then a **Model**. Both are required. A blank selection leaves dependent lists empty. Changing either selection reloads the available reasoning levels. **Worker Default** leaves reasoning unset, while `off` explicitly disables reasoning when offered. If a saved selection disappears, choose an available value again.

## Run text prompts in n8n

Choose **Define Below** to enter a prompt or an expression such as `Summarize {{ $json.description }}`. Choose **Connected Chat Trigger Node** to read each item's `chatInput` field. Both modes require nonblank text.

The node processes items in order. Each item gets its own connection and a fresh session. A successful item returns the final answer in `$json.output` paired with its input. An empty answer fails even if the model sent progress. By default, an error stops the batch and identifies the failed item. With **On Error** set to **Continue**, the node returns a paired `{ error: message }` for that item and proceeds to the next.

**Options → Timeout Seconds** sets the worker's per-prompt deadline, including retries. It defaults to 120 seconds. Enter a positive whole number, such as `1800` for a 30-minute job. The node checks the worker's advertised limit and model selection before opening a session. Cancelling the workflow disconnects the active item and stops the batch, including in continue mode.

### Per-item token usage

When available, `$json.usage` contains the [SDK token counts](#token-usage) for that item's prompt, including reported retries and compaction. Usage stays alongside `$json.output`. Error items and answers without reported counts omit `usage`.

| Downstream expression             | Value                                                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `{{ $json.usage?.inputTokens }}`  | Uncached `input` plus `cacheRead` and `cacheWrite`. Omitted if any term is unknown or the sum exceeds the safe integer range. |
| `{{ $json.usage?.outputTokens }}` | SDK `output`, which already includes reasoning and image output.                                                              |
| `{{ $json.usage?.totalTokens }}`  | The reported total, preserved independently of the breakdowns.                                                                |

For complete reports only, use `{{ $json.usage?.complete ? $json.usage.totalTokens : null }}`. When `complete` is false, the available counts may cover only some attempts. Missing counters are unknown. A reported zero stays zero.

## Structured results in n8n

Choose **Output Format** on the Quasit node. **Text** is the default. For structured results, use one of the following options.

- **JSON Schema** lets you paste a static schema into the node.
- **Connected Structured Output Parser** requires one enabled n8n Structured Output Parser v1.3. Select **Define using JSON Schema** and paste the same schema into the parser. Disconnect the parser before switching to another format.

Describe the submitted object itself. For example, this schema accepts `{ "score": null }` or a score between zero and one.

```json
{
  "type": "object",
  "properties": { "score": { "type": ["number", "null"], "minimum": 0, "maximum": 1 } },
  "required": ["score"],
  "additionalProperties": false
}
```

Use trusted, static configuration within the [schema limits](#limits-and-protocol). The node reads the original schema directly and checks it with the SDK's `compileSchema` before contacting the worker. Expressions, example-generated schemas, missing parsers and incompatible constraints fail the item. The worker validates `submit_response` against that same schema and corrects invalid or missing submissions in the same session. Neither narration nor JSON in a text answer can complete a structured item.

The node passes only the validated value to a connected parser, wrapped as `{ "output": value }`, and checks the parsed value against the original schema. Read the result at `$json.output`, for example `$json.output.score`. Pairing, [per-item usage](#per-item-token-usage) and error handling match text mode. Submitted fields named `output` and `usage` stay at `$json.output.output` and `$json.output.usage`.

### Optional parser repair

Leave **Auto-Fix Format** off to fail the item if the connected parser rejects a submission. To allow one repair, enable it and connect a language model to the parser. A custom retry prompt must include `{error}` and may also use `{completion}` and `{instructions}`. Use a model you trust with the submitted value, parser feedback and formatting instructions.

Quasit corrects missing and invalid submissions in the original session. Only after that session has returned a validated value can a parser failure trigger the separate n8n retry chain. The node runs the inner parser and that chain directly so it can pass the remaining deadline and workflow cancellation signal to the repair model. It never restarts the agent or replays tools. A model may ignore cancellation and finish remotely. The node discards late results.

The final parser transformation or repair must still satisfy the original JSON Schema. For a successfully repaired item, `$json.repairUsage` reports available `inputTokens`, `outputTokens` and `totalTokens` from the repair message's LangChain `usage_metadata`. A missing count sets `complete` to false. With no counts the value is `{ "complete": false }`. Items without repair and error items omit `repairUsage`. Worker counts in `$json.usage` always exclude the repair model.

## OpenAI Codex OAuth

Sign in on the worker host with the intended account. From the repository root after building, use the bundled Pi CLI in a dedicated directory outside the checkout. Skip login if you already have a writable Pi credential store and set `QUASIT_AUTH_PATH` to its absolute path.

```sh
auth_dir="$HOME/.config/quasit"
mkdir -p -m 700 "$auth_dir"
pi_ai="$PWD/packages/runtime/node_modules/.bin/pi-ai"
(cd "$auth_dir" && "$pi_ai" login openai-codex)
export QUASIT_AUTH_PATH="$auth_dir/auth.json"
```

Pi refreshes expiring credentials on demand. Keep the file and its parent directory writable for locking and token rotation. Jobs share the credentials. Each new session starts with an empty conversation, including after a restart.

Before signing in again, stop every worker using this file with SIGTERM or SIGINT and wait for each process to exit. This lets pending refreshes finish before the login CLI replaces credentials. Run `pi-ai login openai-codex` in the directory containing the worker's `auth.json`, then restart the workers and submit a new job.

### Optional account smoke test

This command uses the signed-in account's quota and may update its credentials. Choose an exact model ID available to your account and a supported reasoning level. The example starts a temporary loopback worker and sends one short job through the SDK.

```sh
node packages/runtime/test/codex-smoke.mjs openai-codex/gpt-6-astra low
```

Expect `Codex smoke test passed` with the selected model and level. Run it again to check that a fresh process can reuse the store. Normal tests use simulated provider responses and temporary credentials. They never run this command.

## Prometheus metrics

Set `QUASIT_METRICS_PORT` to enable a separate HTTP listener. For example, start the worker with `QUASIT_METRICS_PORT=9464 corepack pnpm start` and scrape `http://127.0.0.1:9464/metrics` with GET. Omit the port to disable the listener. `QUASIT_METRICS_HOST` defaults to `127.0.0.1` independently of the RPC address. The metrics endpoint uses plain HTTP without authentication. Bind it only where trusted collectors can reach it.

Embedded workers accept `listen({ runtime, token, metrics: { port: 0 } })`. Port zero selects a free port, available as `worker.metricsPort`. Each worker has an independent registry. Both listeners must bind for startup to succeed. Calling `worker.close()` or sending SIGINT or SIGTERM to the CLI stops both listeners and closes scrape connections while the worker drains outstanding work.

- `quasit_active_sessions` includes opening, running and idle sessions. Session counters track opens, closes, idle expirations, capacity rejections and disposal failures.
- `quasit_prompts_total` and `quasit_prompt_duration_seconds` record each finished prompt once, including time spent on tools, retries and compaction. The `outcome` label is `success`, `error`, `cancelled` (explicit cancellation, session close, disconnect or shutdown) or `timeout` (worker deadline). The existing `stats()` and log totals are inclusive. `failed` includes cancellations and timeouts, and `cancelled` includes timeouts.
- `quasit_input_tokens_total` includes cache reads and writes. `quasit_output_tokens_total` includes reasoning. Each counter sums known values across attempts, including partial reports and attempts before a failure. SDK usage events still require both input and output counts. `quasit_retries_total` groups retries by `validation`, `missing`, `batch`, `provider` or `compaction`.
- `quasit_worker_auth_failures_total` counts rejected worker credentials. `quasit_provider_auth_failures_total` counts prompts with a provider HTTP 401, a recognized authentication code or a Pi credential store or refresh failure. Each prompt counts once even if a retry succeeds. Other provider errors can lack a recognizable sign-in signal.
- `quasit_last_provider_auth_failure_timestamp_seconds` and `quasit_last_successful_prompt_timestamp_seconds` use Unix seconds and start at zero. Metrics reset on restart. Labels never include session IDs, credentials, raw errors or task content.

## Run a job

From the workspace root, run this example with `node --input-type=module` on stdin. The client needs only `QUASIT_TOKEN`. A real run uses the configured provider account.

```js
import { connect } from '@quasit/client';

const client = await connect({ port: 7421, token: process.env.QUASIT_TOKEN });
try {
  const [worker] = await client.listWorkers();
  const [model] = await client.listModels(worker.id);
  const result = await client.run({
    worker: worker.id,
    model: model.id,
    prompt: 'Use order_count to find the number of pending orders.',
    tools: [
      {
        name: 'order_count',
        description: 'Return the number of pending orders.',
        inputSchema: { type: 'object', additionalProperties: false },
        execute: () => 7,
      },
    ],
    outputSchema: {
      type: 'object',
      properties: { count: { type: 'integer', minimum: 0 } },
      required: ['count'],
      additionalProperties: false,
    },
  });
  console.log(result.type === 'structured' ? result.output : result.text);
  console.log(result.usage);
} finally {
  client.close();
}
```

For a structured result, `result.output` contains exactly the validated submission, here `{ count: 7 }`. Omit `outputSchema` to receive a text result in `result.text`. Optional `onUpdate` receives progress, usage, retry and tool events. Progress can contain sensitive model output. Schema validation checks shape and cannot establish factual accuracy or authorize an action.

`client.run()` attempts to close its session on every exit. If cleanup fails, the SDK emits a `QUASIT_CLEANUP_FAILED` process warning and preserves the prompt result or error. To retain context, use `await client.createSession({ worker, model, tools })`, then `await session.prompt({ prompt })` and `await session.close()` in a finally block. Only one prompt can run per session. Independent sessions may overlap on one connection. A failed or cancelled turn ends its session. A progress listener that throws or rejects while its turn is active also closes the session.

Pass an `AbortSignal` as `signal` to a run or prompt, or call `session.cancel()`. A signal passed to `connect()` instead controls the entire connection, including setup and all sessions on it. Tool callbacks receive `(args, { signal, callId })` and return JSON or a promise of JSON. Honor cancellation and independently authorize tool actions. A timeout or disconnect can leave an action's outcome unknown. Quasit never reconnects and replays it. Handle `QuasitError.code` using `codes` from the SDK.

## Token usage

Both `client.run()` and `session.prompt()` return optional `result.usage` metadata alongside the answer. Each prompt starts fresh, even on a reused session. The counts include every reported model attempt for that prompt, including provider retries, structured corrections and compaction.

```js
const { usage } = await session.prompt({ prompt: 'Summarize the previous answer.' });
if (usage?.complete) console.log(usage.totalTokens);
```

The SDK exports `TokenUsage` with the harness's token categories.

- `input` counts uncached input. Add `cacheRead` and `cacheWrite` for the full input count used by per-attempt progress events and worker metrics. `cacheWrite1h` is part of `cacheWrite`.
- `output` includes `reasoning` and `imageOutput` when the provider reports those breakdowns.
- `totalTokens` sums the harness's reported totals directly. Adding the breakdowns again would double-count tokens.

If no counts are available, `usage` is absent. If an attempt lacks any of the five main counts, `complete` is false and each field sums only the values available for it. Optional breakdowns can cover fewer attempts. An absent counter is unknown. A reported zero stays zero, including when the harness itself fills in a missing provider value with zero.

## Workflow configuration and task data

Give worker credentials only to clients you trust to define workflows. Quasit assumes the workflow author can configure the worker's jobs. The worker cannot tell how the client obtained a schema.

| Source                                        | How to treat it                                                                                                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static settings chosen by the workflow author | Trusted configuration. Examples include the worker and model, instructions, enabled tools, tool input schemas, and the output schema and its patterns.                      |
| Values supplied for a run                     | Potentially untrusted data. Examples include the task prompt, chat messages, webhook payloads, input items, tool results, model-generated tool arguments and final answers. |

In n8n, a prompt template saved in the editor is configuration. Its rendered prompt contains data. For example, a workflow can put `{{ $json.description }}` in the prompt while keeping a fixed schema in the parser. Do not use `{{ $json.pattern }}` to build that schema. If an item selects a schema, map its value to a reviewed set of schemas. Only import tool definitions from sources you trust to supply configuration.

## Limits and protocol

The [JSON Schemas](packages/protocol/schemas) define protocol version 1. Each frame is one UTF-8 JSON-RPC 2.0 message terminated by LF, up to 1 MiB including LF. Use unique string or integer request IDs. Batches are unsupported. The first request must be `initialize` with `{ version: 1, token }`. A failed initialization returns an error and closes the connection. Session IDs belong to the authenticated connection. The worker sends `tools/call` requests and `session/update` notifications on that connection. Workers advertising the `prompt-usage` capability accept `includeUsage: true` on `session/prompt`. The SDK requests it automatically and omits the flag for older workers. Clients may send opaque session metadata for correlation. The worker does not grant permissions based on it.

Each direction allows 128 outstanding RPCs per connection. The client leaves one slot available for short requests when starting prompts. At capacity, up to 128 cancellation and close requests can wait for the next available slots. Other requests fail with `codes.busy`.

Default capacity is eight sessions across all connections, with five minutes of idle time between prompts. Each prompt has a 30-minute deadline, 64 conversational model turns, 128 tool calls, two structured corrections and 256 KiB of combined assistant content and tool results. Clients can lower these at session creation with `timeoutMs`, `maxTurns`, `maxToolCalls`, `maxCorrections` and `maxOutputBytes`. Use `client.describeWorker(id)` for the server ceilings. Without an explicit timeout, the client reads the worker’s default with `workers/describe` before opening a session. Provider retries and compaction share the prompt deadline. Each compaction attempt contributes to token usage and the output byte budget. Summaries do not consume conversational turns and cannot start once those turns are exhausted. The worker prints aggregate counters once a minute.

Tool inputs and structured results use [a strict draft-07 subset](packages/protocol/src/schema.ts) with object roots, at most 32 KiB per schema and 12 nested levels. It supports typed properties, required fields, additional properties, arrays with a single item schema, enums, constants, numeric and size bounds, and [string patterns](#string-patterns). References, defaults and combinators are rejected. Tool names must be unique and `submit_response` is reserved.

The [pinned Pi patch](packages/runtime/patches/pi-ai-strict-arguments.patch) requires complete tool arguments to parse as JSON before schema validation. Pi otherwise repairs invalid escapes and accepts blank input as an empty object. Recheck the parser tests when upgrading Pi.

Pi uses in-memory settings and sessions with ambient project resources disabled. Provider-side retention and anything recorded by the client are separate.

### String patterns

Ajv applies `pattern` to strings using [ECMAScript regular expressions in Unicode mode](https://ajv.js.org/json-schema.html#pattern). A match anywhere in the string is enough. Use anchors to match the entire value. For example, `{ "type": "string", "pattern": "^(?:item|order)-[0-9]+$" }` accepts `item-007` and `order-42`.

Malformed patterns fail before inference with `codes.invalid` and a JSON Pointer relative to the request parameters, such as `/tools/1/inputSchema/properties/id/pattern` or `/outputSchema/properties/id/pattern`.

## Development

Edit the draft-07 files in [protocol schemas](packages/protocol/schemas) to change the wire contract. Each file under [methods](packages/protocol/schemas/methods) defines `params` and `result` in its `definitions` section. Its relative path gives the RPC name, so [session/prompt.json](packages/protocol/schemas/methods/session/prompt.json) defines `session/prompt`. Reference shared schemas with relative `$ref` paths.

Workspace builds and type checks run [the generator](packages/protocol/scripts/generate.mjs) before TypeScript. Run `corepack pnpm run generate` to refresh editor types separately. The generated module is ignored by Git. It bundles the schemas for Ajv and provides the TypeScript types behind `Params<M>` and `Reply<M>`. Client-supplied schemas still use the restricted runtime validator.

Give each source file one responsibility. Keep package entry points to named re-exports and place tests for each behavior in the corresponding package’s `test/` directory. ESLint limits source files to 100 nonblank lines, inline objects to three levels, and `new` expressions to 30 lines. Keep constants next to their consumer until at least two files import them. Run `corepack pnpm exec eslint . --fix` to format TypeScript and group imports.

```sh
corepack pnpm run check
corepack pnpm run test:retention
```

The first command builds the workspace, runs Vitest, and checks ESLint and Prettier. Tests use a scripted Pi provider, local sockets and a temporary TLS certificate generated by OpenSSL. They need no real provider credentials. The separate retention test runs 3,000 jobs in a disposable directory, checks session cleanup and file creation, and samples heap after GC. It disables the scripted provider's simulated remote prompt cache.

To include the real n8n parser in the scripted tests, set `N8N_LANGCHAIN_DIR` to the absolute path of `packages/@n8n/nodes-langchain` in a trusted n8n checkout with its dependencies installed and workspace dependencies built. Run `corepack pnpm run check` with that variable set. Without it the suite uses parser doubles and skips the host-specific cases.

Use `corepack pnpm --filter @quasit/worker run build` for a focused build, `corepack pnpm run clean` to remove compiler outputs, and `corepack pnpm run format:write` to apply formatting. Run `corepack pnpm run hooks:install` to set this checkout's Git hooks path to `.githooks`.

## License

[MIT](LICENSE)
