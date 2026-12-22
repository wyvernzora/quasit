# @quasit/catalog

`filesystemCatalog(formats, workspace = process.cwd())` returns a
[`TaskCatalog`](../core/src/task-catalog.ts) for `<workspace>/tasks/`. Inject it into a host and
take one snapshot per run. The catalog never imports or executes a task.

`formats` maps each driver name a manifest may use to that driver's
[`TaskFormat`](../core/src/task.ts): its implementation file, its extra manifest keys and how
the file becomes an artifact. The catalog names no driver itself. `@quasit/driver-typescript` exports
`typescriptTask` and `@quasit/driver-inference` exports `inferenceTask`.

```ts
import { filesystemCatalog } from '@quasit/catalog';
import { inferenceTask } from '@quasit/driver-inference';
import { typescriptTask } from '@quasit/driver-typescript';

const catalog = filesystemCatalog({ typescript: typescriptTask, inference: inferenceTask });
const { tasks } = await catalog.snapshot();
const route = tasks.get('support/route-ticket');
```

A snapshot names no commit, because the catalog reads a working tree.

## Layout

Each leaf directory holds `task.yaml` and exactly one implementation. A namespace can also
contain its own task. Use regular UTF-8 files and directories throughout the tree. Symlinks
are rejected, including a symlink at `tasks/`.

```text
tasks/
  support/
    route-ticket/
      task.yaml
      task.ts
    classify-message/
      task.yaml
      task.md
```

Names default to the directory relative to `tasks/`, with slash separators. An optional
`name` overrides the logical name. Names must be unique. Each segment of a name, directory
or binding target starts with an ASCII letter, digit, underscore or hyphen and may also
contain dots after that. Names and targets never select files.

## Task formats

| Field              | Meaning                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| `file`             | The implementation file beside `task.yaml`, such as `task.ts`                                    |
| `keys`             | Optional. The manifest keys the format adds to the common ones                                   |
| `prepare(options)` | Receives those keys before the file is read and returns a function from its text to the artifact |

A directory that holds the files of two formats fails. An error from `prepare` or from the
function it returns fails the snapshot. Each driver documents its own format:
[TypeScript](../driver-typescript/README.md#task-format) and
[inference](../driver-inference/README.md#task-format).

## Manifest

For example, put the following in `support/route-ticket/task.yaml` under `tasks/`.

```yaml
description: Choose a queue for each claimed ticket
driver: typescript
input:
  type: object
  properties:
    items:
      type: array
      items:
        type: object
        properties:
          message: { type: string }
        required: [message]
  required: [items]
  additionalProperties: false
output:
  type: object
  properties:
    queues: { type: array, items: { type: string } }
  required: [queues]
  additionalProperties: false
tools:
  - alias: classify
    target: support/classify-message
limits:
  timeoutMs: 10000
  maxToolCalls: 10
triggers:
  - source: support/claim-tickets
    every: 60
    with: { leaseSeconds: 600, limit: 10 }
```

Use a single YAML mapping with JSON-compatible values, unique keys and no aliases. Every
manifest requires a `driver` registered in `formats`, a `description` and explicit object-root
`input` and `output` schemas from the [core subset](../core/src/compile-schema.ts). Unknown
settings fail validation, including a key that only another format adds.

- Optional `tools` entries request a target by name. Each alias must be unique, with 1–64
  ASCII letters, digits, underscores or hyphens. `submit_response` is reserved. Add a
  `revision` string to pin a target or an `expected` mapping with both `input` and `output`
  schemas. An optional `with` mapping pins part of the target's input for every call through
  the alias, such as `with: { namespace: notes }`, and the caller sees the input without those
  properties. An empty mapping is the same as none and the manifest leaves it out. The catalog
  checks only that `with` is a mapping. The engine checks the values against the target when a
  run binds it. The host resolves targets and decides which requests to grant.
- Optional `limits` accepts nonnegative safe integers for `timeoutMs`, `maxDepth`,
  `maxConcurrency`, `maxToolCalls`, `maxModelRequests`, `maxTokens` and `maxBytes`.
- Optional `triggers` entries name a `source`, like a tool target. `every` is optional and, when
  present, a whole number of seconds from 1 to 2147483; the manifest leaves it out when it is
  absent. `with` is an optional mapping of settings, default `{}`, and `overlap` an optional
  boolean, default `false`. The manifest carries both defaults. The catalog checks only the
  shape and does not know which sources the host provides itself. The host resolves the sources,
  requires `every` for a source that is a task and polls those. An optional `id` of 1–64
  lowercase letters, digits or hyphens, not starting with a hyphen, tells apart triggers of one
  workflow that share a source; the manifest carries it only when present. The catalog does not
  check that IDs are unique; the host does.

## Revisions

Each snapshot scans the workspace afresh. File and validation errors reject the snapshot
with `QuasitError` and `codes.invalid`. The SHA-256 revision covers both file contents, the
resolved manifest and the prepared artifact. Later edits leave previously returned revisions
frozen. Use a stable, reviewed checkout during loading. A scan reads individual files and
does not provide an atomic filesystem transaction across edits.
