# Quasit

Quasit runs Pi inference in your Node.js process. Pass a prompt, local tool callbacks and an optional JSON Schema to [`@quasit/driver-inference`](packages/driver-inference). Each job gets a fresh conversation. Only a validated `submit_response` call can finish a structured job.

[`@quasit/driver-typescript`](packages/driver-typescript) runs prepared JavaScript modules in a fresh QuickJS worker with JSON tools and execution limits.

Inspect recorded runs through the [core SDK](packages/core/README.md#inspect-a-run) or the [CLI handlers](packages/cli/README.md) with a host-supplied `RunReader`.

The [design draft](docs/DESIGN.md) describes the engine, the HTTP and MCP connections and the proposed OpenAPI connections, triggers, git versioning and web IDE. The previous standalone worker, wire protocol, client SDK and n8n integration are available on [`archive/wire-v1`](https://github.com/wyvernzora/quasit/tree/archive/wire-v1).

The [roadmap](docs/ROADMAP.md) orders the work to replace n8n and the checks for migrating workflows.

## Run a job

Use Node.js 24 and Corepack from the repository root. Install scripts are disabled.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run build
```

Set `OPENAI_API_KEY` for the example below, or use [Codex OAuth](#openai-codex-oauth) with the matching model ID. Run the example with `node --input-type=module` on stdin. It uses the provider account's quota.

```js
import { createInferenceDriver } from '@quasit/driver-inference';

const model = 'openai/gpt-4.1';
const runtime = await createInferenceDriver({ models: [model] });
try {
  const result = await runtime.run({
    model,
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
  await runtime.close();
}
```

Use the exact `provider/model` IDs supported by Pi. The runtime checks model configuration and credential availability at startup. Inspect `runtime.models` for allowed IDs and reasoning levels. Provider access is checked during inference.

## Inference tasks

The same `createInferenceDriver()` result implements the engine's `TaskDriver` interface. Register it under `inference` with a [catalog](packages/catalog/README.md#inference) of reviewed tasks. This example uses the catalog's `support/classify-message` example without any tool grants.

```ts
import { filesystemCatalog } from '@quasit/catalog';
import { createEngine } from '@quasit/core';
import { createInferenceDriver, inferenceTask } from '@quasit/driver-inference';

const inference = await createInferenceDriver({ models: ['openai/gpt-4.1'] });
const tasks = filesystemCatalog({ inference: inferenceTask });
const engine = createEngine({ tasks, drivers: { inference } });
try {
  const { output } = await engine.invoke('support/classify-message', {
    message: 'Where is my order?',
  });
  console.log(output);
} finally {
  await engine.close();
}
```

Version 1 uses `{ instructions, model, reasoningEffort? }` from the artifact and the input and output schemas from the manifest. Each invocation gets a fresh conversation. The runtime sends validated input as a JSON user message, keeps instructions in the system prompt and requires a validated `submit_response`. Only [granted aliases](packages/core/README.md#tool-grants) are advertised alongside that terminal tool.

Use the `onEvent` option of `invoke` for provisional text, retry reasons and incremental token usage. Each dispatched attempt contributes once, including failed requests and compaction. If Pi omits any of the five main counts, the event has `complete: false` and includes only the counts Pi supplied. Pi sometimes supplies zeros even when a provider omits usage. Those zeros count as reported values, so a complete event can contain all zeros. A denied reservation contributes no usage.

When provided, `invocation.reserveModelRequest()` runs before each Pi provider call, including agent and summary retries. Calls made through the engine request zero internal retries from providers. Codex uses SSE to prevent a WebSocket failure from triggering a second dispatch under one reservation. Other providers may perform transport retries that Pi does not expose. Direct jobs retain their existing transport settings.

Shared limits across the invocation tree belong to the engine. The adapter uses the invocation handle to reserve requests, report usage, dispatch granted calls and honor cancellation. The [per-prompt limits](#limits-and-metrics) configured in `createInferenceDriver` apply independently to tasks and direct jobs. For example, `maxOutputBytes` bounds one prompt’s buffered content and stays independent of the engine’s shared byte budget.

The engine owns the registered runtime. Direct calls and nested tasks share its session limit. A nested call at capacity fails with `codes.busy`. Cancellation propagates to Pi and the engine waits for session cleanup before releasing capacity.

## Sessions and tools

- `runtime.run()` opens and closes a session for one prompt. To keep context, use `await runtime.createSession({ model, tools })`, then `await session.prompt({ prompt })`. Always `await session.close()` in a `finally` block.
- A session accepts one prompt at a time. Independent sessions may overlap. A failed or cancelled prompt ends its session.
- Without an output schema, the answer is `result.text`. With a schema, `result.output` holds the validated submission. Optional `onUpdate` receives provisional text, tool status, usage and retry events. Progress may contain sensitive data.
- Tool callbacks receive `(args, { signal })` and return JSON or a promise of JSON. The signal fires on cancellation and at the end of the turn. Authorize actions in the host and honor cancellation. An interrupted write may have completed. Reconcile it before retrying.

Pass an `AbortSignal` as `signal` to a run or prompt. Handle `QuasitError.code` with the exported `codes`. Cancellation rejects the prompt promptly. The runtime holds the slot until Pi finishes cleanup. `await runtime.close()` stops new sessions, cancels active turns and waits for cleanup and credential writes. A provider that ignores cancellation can delay shutdown.

## OpenAI Codex OAuth

Sign in on the host with the intended account. From the repository root after building, use the bundled Pi CLI in a dedicated directory outside the checkout. Skip login if you already have a writable Pi credential store and pass its absolute path as `authPath` to `createInferenceDriver`.

```sh
auth_dir="$HOME/.config/quasit"
mkdir -p -m 700 "$auth_dir"
pi_ai="$PWD/packages/driver-inference/node_modules/.bin/pi-ai"
(cd "$auth_dir" && "$pi_ai" login openai-codex)
export QUASIT_AUTH_PATH="$auth_dir/auth.json"
```

Pi refreshes expiring credentials on demand. Keep the file and its parent directory writable for locking and token rotation. Jobs share the credentials. Each new session starts with an empty conversation, including after a restart.

Pass `authPath: process.env.QUASIT_AUTH_PATH` when creating the runtime. Before signing in again, close every runtime using this file so pending refreshes finish before the CLI replaces credentials.

### Optional account smoke test

This command uses the signed-in account's quota and may update its credentials. Choose an exact model ID available to your account and a supported reasoning level. The example runs one short job in the current process.

```sh
node packages/driver-inference/test/codex-smoke.mjs openai-codex/gpt-6-astra low
```

Expect `Codex smoke test passed` with the selected model and level. Run it again to check that a fresh process can reuse the store. Normal tests use simulated provider responses and temporary credentials. They never run this command.

## Token usage

Both `runtime.run()` and `session.prompt()` return optional `result.usage` metadata alongside the answer. Each prompt starts fresh, even on a reused session. The counts include every reported model attempt for that prompt, including provider retries, structured corrections and compaction.

```js
const { usage } = await session.prompt({ prompt: 'Summarize the previous answer.' });
if (usage?.complete) console.log(usage.totalTokens);
```

The runtime exports `TokenUsage` with the harness's token categories.

- `input` counts uncached input. Add `cacheRead` and `cacheWrite` for the full input count used by per-attempt progress events and runtime counters. `cacheWrite1h` is part of `cacheWrite`.
- `output` includes `reasoning` and `imageOutput` when the provider reports those breakdowns.
- `totalTokens` sums the harness's reported totals directly. Adding the breakdowns again would double-count tokens.

If no counts are available, `usage` is absent. If an attempt lacks any of the five main counts, `complete` is false and each field sums only the values available for it. Optional breakdowns can cover fewer attempts. An absent counter is unknown. A reported zero stays zero, including when the harness itself fills in a missing provider value with zero.

## Configuration and task data

The host supplies trusted instructions, tool declarations, callbacks, schemas and limits. Treat task input, model arguments, tool replies and final answers as potentially untrusted data. Keep schema patterns and tool grants independent of task data. Validate consequential decisions separately.

## Limits and metrics

Each runtime defaults to eight sessions and five minutes of idle time between prompts. Configure `maxSessions`, `idleMs` and `limits` in `createInferenceDriver`. A session can lower individual limits. Opening, active and idle sessions count toward capacity. Excess requests fail with `codes.busy`.

| Limit            | Default                |
| ---------------- | ---------------------- |
| `timeoutMs`      | 1,800,000 (30 minutes) |
| `maxTurns`       | 64                     |
| `maxToolCalls`   | 128                    |
| `maxCorrections` | 2                      |
| `maxOutputBytes` | 262,144 (256 KiB)      |

Retries and compaction share the prompt deadline. Assistant content, tool results and summaries count toward the byte budget. Use `runtime.stats()` for a snapshot of session counts, outcomes, retries, usage and provider authentication failures. The host owns metrics export.

Tool inputs and structured results use [a strict draft-07 subset](packages/core/src/compile-schema.ts) with object roots, at most 32 KiB per schema and 12 nested levels. It supports typed properties, required fields, additional properties, arrays with a single item schema, enums, constants, numeric and size bounds, and [string patterns](#string-patterns). References, defaults and combinators are rejected. A tool declared with `schemaTier: "foreign"` instead uses [full JSON Schema](docs/DESIGN.md#schema-validation), for schemas published by a third-party server. The same size and depth caps apply. References must be JSON Pointers into the same document and cannot expand past a fixed bound. Recursive references, `$id`, dynamic references, keywords outside the dialect and `uniqueItems` over items without a single scalar type are rejected. These caps guard against accidents and are not a defence against a hostile server: a server-supplied `pattern` runs in the backtracking regular-expression engine, the validator's bookkeeping for a failing value can grow with the square of its size, and the bound on references counts subschemas, not what each costs to check, all on the event loop, where no deadline can interrupt them. A connection's server can therefore stall the engine or exhaust its memory. Choosing the connection is the trusted act. A task's output schema and the schema of a structured submission always use the strict subset. Tool names must be unique and `submit_response` is reserved.

The [pinned Pi patch](packages/driver-inference/patches/pi-ai-strict-arguments.patch) requires complete tool arguments to parse as JSON before schema validation. Pi otherwise repairs invalid escapes and accepts blank input as an empty object. Recheck the parser tests when upgrading Pi.

Pi uses in-memory settings and sessions with ambient project resources disabled. Provider-side retention and anything recorded by the host are separate.

### String patterns

Ajv applies `pattern` to strings using [ECMAScript regular expressions in Unicode mode](https://ajv.js.org/json-schema.html#pattern). A match anywhere in the string is enough. Use anchors to match the entire value. For example, `{ "type": "string", "pattern": "^(?:item|order)-[0-9]+$" }` accepts `item-007` and `order-42`.

Malformed patterns fail before inference with `codes.invalid` and a JSON Pointer relative to the request parameters, such as `/tools/1/inputSchema/properties/id/pattern` or `/outputSchema/properties/id/pattern`.

## Development

Give each source file one responsibility. Keep package entry points to named re-exports and place tests for each behavior in the corresponding package’s `test/` directory. ESLint limits source files to 100 nonblank lines, inline objects to three levels, and `new` expressions to 30 lines. Keep constants next to their consumer until at least two files import them. Run `corepack pnpm exec eslint . --fix` to format TypeScript and group imports.

```sh
corepack pnpm run check
corepack pnpm run test:retention
```

The first command builds the workspace, runs Vitest, and checks ESLint and Prettier. Tests use scripted Pi providers and simulated credential refreshes. They need no real provider credentials. The separate retention test runs 3,000 jobs in a disposable directory, checks session cleanup and file creation, and samples heap after GC. It disables the scripted provider's simulated remote prompt cache.

Use `corepack pnpm --filter @quasit/driver-inference run build` for a focused build, `corepack pnpm run clean` to remove compiler outputs, and `corepack pnpm run format:write` to apply formatting. Run `corepack pnpm run hooks:install` to set this checkout's Git hooks path to `.githooks`.

## License

[MIT](LICENSE)
