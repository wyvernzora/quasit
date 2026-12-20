# @quasit/catalog

`filesystemCatalog(workspace = process.cwd())` returns a
[`CellCatalog`](../core/src/cell-catalog.ts) for `<workspace>/cells/`. Inject it into a host and
take one snapshot per run. The catalog never imports or executes a cell.

```ts
import { filesystemCatalog } from '@quasit/catalog';

const catalog = filesystemCatalog();
const cells = await catalog.snapshot();
const route = cells.get('support/route-ticket');
```

## Layout

Each leaf directory holds `cell.yaml` and exactly one implementation. A namespace can also
contain its own cell. Use regular UTF-8 files and directories throughout the tree. Symlinks
are rejected, including a symlink at `cells/`.

```text
cells/
  support/
    route-ticket/
      cell.yaml
      cell.ts
    classify-message/
      cell.yaml
      cell.md
```

Names default to the directory relative to `cells/`, with slash separators. An optional
`name` overrides the logical name. Names must be unique. Each segment of a name, directory
or binding target starts with an ASCII letter, digit, underscore or hyphen and may also
contain dots after that. Names and targets never select files.

## TypeScript

For example, put the following in `support/route-ticket/cell.yaml` under `cells/`.

```yaml
description: Choose a queue for a ticket
runtime: typescript
input:
  type: object
  properties:
    message: { type: string }
  required: [message]
  additionalProperties: false
output:
  type: object
  properties:
    queue: { type: string }
  required: [queue]
  additionalProperties: false
tools:
  - alias: classify
    target: support/classify-message
limits:
  timeoutMs: 10000
  maxToolCalls: 1
```

Place a single, self-contained `cell.ts` beside it.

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

The version 1 payload is `{ source: string }`. The TypeScript compiler strips types and
emits ES2022 JavaScript as an ES module. The loader checks module syntax and expects a
default function or arrow, optionally declared locally first. Runtime imports and external
re-exports are unsupported. Preparation performs no semantic type checking, JSDoc extraction,
schema generation or drift detection. Handwritten interfaces are independent of the schemas.

## Inference

For `support/classify-message/cell.yaml`, use the same explicit input and output schemas with
these settings. Omit the routing cell's tool request.

```yaml
description: Classify the message by topic
runtime: inference
model: openai/gpt-4.1
```

Put reviewed instructions such as “Return the orders queue for order questions and general
otherwise” in `cell.md`. The version 1 payload is
`{ instructions: string, model: string, reasoningEffort?: string }`. Markdown is preserved
verbatim. Use a `provider/model` ID. Optional `reasoningEffort` accepts `off`, `minimal`, `low`,
`medium`, `high`, `xhigh` or `max`. Model availability and supported levels depend on the runtime.

## Validation and revisions

Use a single YAML mapping with JSON-compatible values, unique keys and no aliases. Both
runtimes require a description and explicit object-root schemas from the
[core subset](../core/src/compile-schema.ts). Unknown settings fail validation.

- Optional `tools` entries request a target by name. Each alias must be unique, with 1–64
  ASCII letters, digits, underscores or hyphens. `submit_response` is reserved. Add a
  `revision` string to pin a target or an `expected` mapping with both `input` and `output`
  schemas. The host resolves targets and decides which requests to grant.
- Optional `limits` accepts nonnegative safe integers for `timeoutMs`, `maxDepth`,
  `maxConcurrency`, `maxToolCalls`, `maxModelRequests`, `maxTokens` and `maxBytes`.

Each snapshot scans the workspace afresh. File and validation errors reject the snapshot
with `QuasitError` and `codes.invalid`. The SHA-256 revision covers both file contents, the
resolved manifest and the prepared artifact. Later edits leave previously returned revisions
frozen. Use a stable, reviewed checkout during loading. A scan reads individual files and
does not provide an atomic filesystem transaction across edits.
