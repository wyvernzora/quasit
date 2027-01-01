# @quasit/driver-http

`httpConnection` is the `ConnectionDriver` for connection entries whose `driver` is `http`.
Register it with [`connectionsOf`](../connections/README.md), which describes the entries and how
secrets are read.

| Key       | Meaning                                                                               |
| --------- | ------------------------------------------------------------------------------------- |
| `driver`  | `http`                                                                                |
| `baseUrl` | An `http` or `https` URL without credentials, query or fragment                       |
| `auth`    | Optional. `header` is the header name. `secret` names the secret whose value it sends |

`httpConnectionWith(handOff, check, outcome)` is the same driver for a host that decides
[before each request](../connections/README.md#before-each-request) whether it may leave, and that
can be [waited for](../connections/README.md#waiting-for-the-host) first. It is told
[what becomes of it](../connections/README.md#what-becomes-of-a-request). Each can be left out.
`method` is the HTTP method of the call.

## The `request` tool

An `http` connection publishes one tool, `<name>/request`, such as `tickets-api/request`. Listing it
contacts nothing. Its contract is authored here and uses the strict schema tier. It never declares
[`readOnly`](../core/README.md#tool-grants), because each call chooses its own method.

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
- Errors carry no cause and quote no request. Each fails the call with `tool`. Two
  are reported to the calling task as a `ToolError` from `@quasit/core`, a fixed sentence it
  reads with `reportedError` and that the trace records with the failed call when history
  captures the call's output: a body on a `GET` or `HEAD`, and a response body over the cap.
  Any other failure carries no text.
- A server that copies the credential into its response body would expose it to the task and
  the history. Connect only to servers that do not.
- The response body is capped at 1 MiB (1,048,576 bytes), whatever the run's byte budget.
  Reading stops and the call fails as soon as the cap is passed. The cap applies after content
  decoding.
- The tool passes its abort signal to the client, which covers the request and the body read.
  A network failure or abort fails the call.
- Each call sends one request, whatever its method and whatever comes back: nothing sends it again
  after a lost reply or a `421 Misdirected Request`, which is a result like any other status. There
  are no retries and no caching. The run's deadline is the only time limit, except that a connection
  that is not made in 10 seconds fails the call.
- The tool sends over the [sender](../connections/README.md#sending-a-request) of its connection. A
  response body that breaks off before the end its framing or its compression declares fails the call.
- A response body that only the close of the connection ends fails the call, whatever its status and
  even when it parses, since nothing tells it from a body that was cut. A server must give a body a
  `Content-Length` or send it chunked. The answer to a `HEAD`, a 204, a 205 and a 304 have no body
  and need neither. The request was sent: a caller that sees the call fail does not know whether the
  server acted on it.
- Closing the connection waits for the requests in flight. A later call fails and sends nothing.
