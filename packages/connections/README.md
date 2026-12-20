# @quasit/connections

`loadConnections(source, env, drivers)` parses the text of `connections.yaml` and returns
`{ sources, close }`. `drivers` maps each name an entry can give as `driver` to the
`ConnectionDriver` that builds it. The package exports `httpConnection` and `mcpConnection` for the
host to register. Pass `sources` to `createEngine` as [tool sources](../core/README.md#tool-sources)
and call `close()` after closing the engine. The host reads the file and chooses the environment.

```ts
import { readFile } from 'node:fs/promises';

import { httpConnection, loadConnections, mcpConnection } from '@quasit/connections';
import { createEngine } from '@quasit/core';

const connections = loadConnections(await readFile('connections.yaml', 'utf8'), process.env, {
  http: httpConnection,
  mcp: mcpConnection,
});
const engine = createEngine({ tasks, drivers, sources: connections.sources, policy });
try {
  await engine.invoke('support/open-ticket', input);
} finally {
  await engine.close();
  await connections.close();
}
```

## File format

Each top-level key names a connection and its tool namespace. Names contain only ASCII letters,
digits, underscores and hyphens. An empty file, or one holding only comments, yields no connections.

```yaml
tickets-api:
  driver: http
  baseUrl: https://tickets.internal.example/api
  auth: { header: Authorization, secret: TICKETS_TOKEN }
policy:
  driver: mcp
  url: https://policy.internal.example/mcp
  auth: { header: Authorization, secret: POLICY_TOKEN }
```

The file must be JSON-compatible YAML: no aliases, custom tags or non-finite numbers. Unknown keys,
unregistered drivers and duplicate keys fail the load. This package provides the `http` and
[`mcp`](#mcp-connections) drivers.

| Key       | Meaning                                                                                |
| --------- | -------------------------------------------------------------------------------------- |
| `driver`  | `http`                                                                                 |
| `baseUrl` | An `http` or `https` URL without credentials, query or fragment                        |
| `auth`    | Optional. `header` is the header name. `secret` names the environment variable to send |

The loader reads each secret from `env` and sends its value verbatim as the named header. A missing
or empty variable fails the load with an error that names the variable and the connection. A value
that is not printable ASCII without leading or trailing spaces also fails, without quoting it.
`Content-Type` cannot carry the secret because the tool sets it.

## The `request` tool

An `http` connection publishes one tool, `<name>/request`, such as `tickets-api/request`. Listing it
contacts nothing. Its contract is authored here and uses the strict schema tier.

Input:

```json
{
  "type": "object",
  "properties": {
    "method": {
      "type": "string",
      "enum": ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
    },
    "path": { "type": "string", "pattern": "^/", "maxLength": 2048 },
    "query": { "type": "object", "additionalProperties": { "type": "string" } },
    "body": {}
  },
  "required": ["method", "path"],
  "additionalProperties": false
}
```

Output:

```json
{
  "type": "object",
  "properties": {
    "status": { "type": "integer", "minimum": 100, "maximum": 599 },
    "json": {},
    "text": { "type": "string" }
  },
  "required": ["status"],
  "additionalProperties": false,
  "minProperties": 2,
  "maxProperties": 2
}
```

The published schemas also carry descriptions. Each result has `status` and exactly one of `json`
or `text`. A response whose `Content-Type` is `application/json` or `application/*+json` and whose
body parses becomes `json`. Any other body, including malformed or empty JSON, becomes `text`,
decoded as UTF-8. Every status is a result, including 4xx, 5xx and redirects. The task decides.

`body` is any JSON value, sent with `Content-Type: application/json`. GET and HEAD take no body.
`query` values are appended in order and encoded. A parameter cannot repeat. TRACE is not offered
because a server answers it by echoing the request, credential included.

## Containment

The request stays on the base URL's origin and under its path. `path` starts with `/` and is
appended to the base path, so `/tickets/7` under `https://tickets.internal.example/api` requests
`/api/tickets/7`. The tool rejects these paths before any network access:

- absolute URLs and scheme-relative paths such as `//other.example`
- backslashes, whitespace and control characters, which the URL parser would rewrite or drop
- `?` and `#`. Query parameters come only from `query`
- a segment that, after one percent-decoding, is `.` or `..` or contains `/`, `\` or `%`.
  This covers `%2e%2e`, `..%2f` and double encoding. A literal `%` in a segment is therefore
  unavailable
- malformed percent-encoding

The resolved URL is then checked again for origin, base path, query and fragment.

## Secrets and limits

- Redirects are returned, never followed, so the credential cannot travel to another origin.
- The task cannot supply headers. Response headers are not returned.
- Errors carry no cause and quote no request. The engine records only the failure code.
- A server that copies the credential into its response body would expose it to the task and
  the history. Connect only to servers that do not.
- The response body is capped at 1 MiB (1,048,576 bytes), the engine's default byte budget per
  run. Reading stops and the call fails as soon as the cap is passed. The cap applies after
  content decoding.
- The tool passes its abort signal to `fetch`, which covers the request and the body read.
  A network failure or abort fails the call.
- Each call sends one request. There are no retries, caching or timeouts beyond the run's.

## MCP connections

An `mcp` connection publishes each tool its server lists, named `<name>/<tool>`, such as
`policy/lookup`. It uses the official MCP TypeScript SDK client over Streamable HTTP only, with no
stdio or SSE fallback. The client declares no sampling, elicitation or roots capability.

| Key      | Meaning                                                                           |
| -------- | --------------------------------------------------------------------------------- |
| `driver` | `mcp`                                                                             |
| `url`    | The MCP endpoint. An `http` or `https` URL without credentials, query or fragment |
| `auth`   | Optional. The same shape and secret rules as `http`                               |

The credential cannot use a header the transport sets: `Accept`, `Last-Event-ID`, `Mcp-Method`,
`Mcp-Name`, `Mcp-Protocol-Version` or `Mcp-Session-Id`.

Loading contacts nothing. The connection opens one session on first use and shares it across runs.
A failed connect, a transport failure, a closed or expired session, an oversized response, or a
response that ends without its result retires the session: the next use connects again, calls
already in flight on the retired session finish, and it closes after the last of them. An
oversized response or a response that ends without its result, such as a stream that closes
first, a `202 Accepted` answer to a request, or a JSON answer that holds no result for its
request, also fails its own call at once. The connection does not resume a response stream,
whatever event ID or retry delay the server sent. Responses are matched to calls by the ID the
server sends. A
JSON-RPC error answer from the server fails only its call. Concurrent runs share one handshake, and
a run still waiting for a handshake whose session is retired meanwhile connects again. The SDK's 60
second request timeout covers its `initialize` request. For the `notifications/initialized` request
that follows, and for every other message that is not a request, the connection waits at most the
same 60 seconds for the response headers and never reads the response body. A run whose signal
aborts stops waiting for the handshake at once, and a later run waits at most until those bounds
before it connects again. `close()` closes every session at once, aborting a handshake or call
still in progress.

### Discovery

Each run that names the connection asks the server for its tools, following every page up to the
SDK's limit of 64. More pages fail the listing. Nothing is cached
between runs. Each tool keeps its input schema as the SDK parsed it, which drops every own
`__proto__` key, and uses the foreign schema tier. It keeps the
server's description, or an empty one, cut to 4,096 characters, the most an inference task
accepts for a tool. A description is advisory text, so the cut never fails a run.

The connection leaves a tool out, so a binding to it fails the run as a missing tool, when:

- its name is not one segment of ASCII letters, digits, `_`, `-` and `.`, starting with a letter,
  digit, `_` or `-`, of at most 128 characters
- another tool on the server has the same name

The other tools of the server stay available. A page that the SDK itself rejects, such as a tool
whose input schema is not an object, fails the listing and the run as `unavailable`.

Listing does not compile schemas. The engine compiles the schemas of each tool a run binds, so a
tool whose schema does not compile in the foreign tier fails, as `unavailable`, only the runs that
bind it. A listing the engine cannot read at all, for example one whose schema nests thousands of
levels deep, fails the connection for that run as `unavailable`. A server can always make its own
connection unavailable.

The MCP specification (revision 2025-11-25, the default this SDK negotiates) says a tool schema
without `$schema` uses JSON Schema 2020-12. The connection publishes such a schema with
`"$schema": "https://json-schema.org/draft/2020-12/schema"` added, so validation follows that
dialect. A schema that declares `$schema` is published as given.

### Results

A tool with an output schema returns its `structuredContent`, which the engine validates against
that schema. A result without an object `structuredContent` fails the call.

A tool without an output schema returns this wrapper:

```json
{
  "content": [{ "type": "text", "text": "Rule 4 applies" }],
  "structuredContent": { "rule": 4 }
}
```

`content` holds the server's content blocks in order, and `structuredContent` is present only
when the server sent one. Both are what the SDK parsed: its parsing drops every own `__proto__`
key anywhere in a result, and the fields a content block's type does not define, such as an extra
field on a text block. The engine validates and returns what the SDK parsed. The published output
schema is:

```json
{
  "type": "object",
  "properties": {
    "content": { "type": "array", "items": { "type": "object" } },
    "structuredContent": {}
  },
  "required": ["content"],
  "additionalProperties": false
}
```

A result with `isError: true` fails the call. The error message includes the result's text blocks,
joined by newlines, with the secret replaced by `[redacted]` if the server echoed it, then cut to
1,024 characters. The engine records only its failure code, as for any host tool. Transport and
protocol errors fail the call with a message that names only the tool.

### Secrets, timeouts and limits

- The host attaches the credential to each request for the endpoint's origin and to no other.
  A redirect is never followed, to the same origin or another: it fails the request, so configure
  the URL the server answers at.
- The connection does not open the standalone server-to-client event stream. It needs no server
  notifications. It answers every GET the SDK would send locally with 405, as a server without
  that stream would.
- The SDK's own validation of structured results is disabled. The engine validates each result
  against the contract the run listed.
- Each list and call passes its abort signal to the SDK. The SDK's per-request timer is set to
  its maximum, about 24.8 days, so the run's deadline governs instead of the SDK's 60 second
  default. Aborting a call sends the server a cancellation and closes the call's response stream.
  A response stream also closes as soon as its result arrives, even if the server leaves it open.
- Each HTTP response body is capped at 4 MiB (4,194,304 bytes), room for a 1 MiB result sent both
  as structured content and as text. Past the cap the call fails and the session is retired. The
  engine then charges the result against the run's byte budget.
