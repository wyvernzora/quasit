# @quasit/api

The document of the server's HTTP API, [`openapi.yaml`](openapi.yaml), in OpenAPI 3.1.1. It is
written by hand and is the source: the server is checked against it, and code is generated from
it, never the reverse.

The package exports the document as `apiDocument`, an object parsed from the YAML when it is
generated, so nothing parses YAML at run time, the TypeScript types of the parts of it that code
reads, a function for every operation, and the types generated from it.

## Call an operation

Each operation is a function named by its `operationId`, such as `readSavedRun(runId, { via })`. It
resolves with what `via` resolves with, typed as the operation's answer, which nothing checks
as it arrives; the server's tests hold each answer the API gives them to the document. The caller
gives `via(url, request)`: it gets the operation's path with its query, without an origin, and
the `RequestInit`, and sends them. The origin, the deadline, the redirects and which statuses fail,
and how, are its to settle, and a call without it rejects. A path parameter is put in the URL as it
is, not encoded.

`@quasit/api/internal` is another name for the same exports. `src/unserved.ts` is written by hand: it has functions and
types of operations that no server answers any more, for the parts of the console that still name them and are on none
of its screens.

## Lint and generate

```sh
corepack pnpm --filter @quasit/api run lint
corepack pnpm --filter @quasit/api run generate
```

`lint` runs Redocly's `recommended` rules, with the rules in [`redocly.yaml`](redocly.yaml) on.
The lint runs with its update notice and telemetry off, so it writes nothing outside the
repository and asks no registry.

`generate` writes `src/generated/` from the document: `openapi.json`, the document as JSON, and,
with [orval](https://orval.dev), `types/`, which holds types only, with each enum as a union of its
literals, and `client.ts`, the functions, which send through the hand-written
[`src/send.ts`](src/send.ts). A function or type the package exports is named in `src/index.ts`. The
generated files are committed. `generate` fails when it wrote no types or no client. `corepack pnpm
run check` lints the document, generates again into `.generate-check/`, which it removes afterwards,
and fails when that fails or the result differs from `src/generated/`. It leaves `src/generated/` as
it is, so the check fails again until the files are generated. Run `generate` after every change to
`openapi.yaml` and commit what it writes. ESLint and Prettier skip `src/generated/`. An interrupted
check can leave `.generate-check/` behind, which Git and ESLint ignore and the next check removes.

## Adding an operation

The document is read by people, by generated clients and by tools that turn each operation into a
tool an agent can call, which skip or mangle what does not follow these rules:

- Every operation has an `operationId`: lowerCamelCase, a verb then a noun, such as
  `readWorkspace`, `listTools` or `saveDraft`, unique in the document. It becomes a tool's name, so
  once merged it never changes.
- `summary` is one line saying what the operation does, written for a model choosing a tool.
  `description` adds what a person needs: preconditions, what is stored and what each refusal
  means.
- There is no `servers` entry: a client calls the origin that the server is on. There is
  no `securitySchemes`: a client has no credentials to send, which the root `security: []` states.
- Every success is an explicit `200`, `201`, `202` or `204`. Each error status is listed with the
  shared `SavedFailure` schema, never as `default`.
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
