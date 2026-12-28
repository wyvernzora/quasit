# @quasit/api

The document of the server's HTTP API, [`openapi.yaml`](openapi.yaml), in OpenAPI 3.1.1. It is
written by hand and is the source: the server is checked against it, and code is generated from
it, never the reverse.

The package exports the document as `apiDocument`, an object parsed from the YAML when it is
generated, so nothing parses YAML at run time, the TypeScript types of the parts of it that code
reads, and, of the types generated from it, only those the server uses so far.

## Lint and generate

```sh
corepack pnpm --filter @quasit/api run lint
corepack pnpm --filter @quasit/api run generate
```

`lint` runs Redocly's `recommended` rules, with the rules in [`redocly.yaml`](redocly.yaml) on.
The lint runs with its update notice and telemetry off, so it writes nothing outside the
repository and asks no registry.

`generate` writes `src/generated/` from the document: `openapi.json`, the document as JSON, and
`types/`, the types [orval](https://orval.dev) generates, types only, with each enum as a union of
its literals so that no generated file holds a value. A type the package exports is named in
`src/index.ts`. The generated files are committed. `corepack pnpm run check` lints the document,
generates again into `.generate-check/`, which it removes afterwards, and fails when the result
differs from `src/generated/` or holds no types, so a document changed without generating, a
generated file edited by hand, or a generator that failed is caught. It leaves `src/generated/` as
it is, so the check fails again until the files are generated. Run `generate` after every change to
`openapi.yaml` and commit what it writes. ESLint and Prettier skip `src/generated/`. An interrupted
check can leave `.generate-check/` behind, which Git and ESLint ignore and the next check removes.

## Adding an operation

The document is read by people, by generated clients and by tools that turn each operation into a
tool an agent can call, which skip or mangle what does not follow these rules:

- Every operation has an `operationId`: lowerCamelCase, a verb then a noun, such as
  `readSettings`, `listRuns` or `startRun`, unique in the document. It becomes a tool's name, so
  once merged it never changes.
- `summary` is one line saying what the operation does, written for a model choosing a tool.
  `description` adds what a person needs: preconditions, what is stored and what each refusal
  means.
- There is no `servers` entry: a client calls the origin it fetched the document from. There is
  no `securitySchemes`: the server authenticates nobody, which the root `security: []` states.
- Every success is an explicit `200`, `201`, `202` or `204`. A `200` or `201` body is an object
  schema at the top level, not a bare `oneOf` or `allOf`. Each error status is listed with the
  shared `Failure` schema, never as `default`.
- Every schema that can be closed is, with `additionalProperties: false`, and every property has
  a `description` unless its name says it all.
- A map whose keys are data, such as secret names, connection names or file paths, may describe
  its entries with `additionalProperties`: a refusal names where the value at fault is only as
  far as the document's own names go, so it carries such a key only when the key is itself a name
  the document declares.
- A `oneOf` of objects told apart by one member, as connections are by `driver`, names that member
  as its `discriminator`, beside `type: object`: the server checks a value by the one schema the
  member names, so a refusal gives that schema's rule and not another's.
- A parameter that is an integer, a number or a boolean says so with `type` in its own schema, as
  one name and not a list, and not behind a `$ref`: the server reads the parameter's text as that
  type before it checks it.
