# @quasit/connections

`loadConnections(source, env)` parses the text of `connections.yaml` and returns
`{ sources, close }`. Pass `sources` to `createEngine` as [tool sources](../core/README.md#tool-sources)
and call `close()` after closing the engine. The host reads the file and chooses the environment.

```ts
import { readFile } from 'node:fs/promises';

import { loadConnections } from '@quasit/connections';
import { createEngine } from '@quasit/core';

const connections = loadConnections(await readFile('connections.yaml', 'utf8'), process.env);
const engine = createEngine({ tasks, runtimes, sources: connections.sources, policy });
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
  type: http
  baseUrl: https://tickets.internal.example/api
  auth: { header: Authorization, secret: TICKETS_TOKEN }
```

The file must be JSON-compatible YAML: no aliases, custom tags or non-finite numbers. Unknown keys,
unknown types and duplicate keys fail the load. `http` is the only type.

| Key       | Meaning                                                                                |
| --------- | -------------------------------------------------------------------------------------- |
| `type`    | `http`                                                                                 |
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
