# @quasit/driver-mcp

`mcpConnection` is the `ConnectionDriver` for connection entries whose `driver` is `mcp`.
Register it with [`connectionsOf`](../connections/README.md), which describes the entries and how
secrets are read.

An `mcp` connection publishes each tool its server lists, named `<name>/<tool>`, such as
`policy/lookup`. It uses the official MCP TypeScript SDK client over Streamable HTTP only, with no
stdio or SSE fallback. The client declares no sampling, elicitation or roots capability.

| Key      | Meaning                                                                                                                      |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `driver` | `mcp`                                                                                                                        |
| `url`    | The MCP endpoint. An `http` or `https` URL without credentials, query or fragment                                            |
| `auth`   | Optional. The same shape as [`http`](../driver-http/README.md) and the same [secret rules](../connections/README.md#entries) |

The credential cannot use a header the transport sets: `Accept`, `Last-Event-ID`, `Mcp-Method`,
`Mcp-Name`, `Mcp-Protocol-Version` or `Mcp-Session-Id`.

`mcpConnectionWith(handOff, check, outcome)` is the same driver for a host that decides
[before each request](../connections/README.md#before-each-request) whether it may leave, and that
can be [waited for](../connections/README.md#waiting-for-the-host) first. It is told
[what becomes of it](../connections/README.md#what-becomes-of-a-request). Each can be left out.
Each message has its own check and its own hand-over, each page of a list too. `method` is
the JSON-RPC method of the message, so a host can tell a `tools/call` from a page of `tools/list`,
and from the handshake (`initialize`, `notifications/initialized`).
It is `response` for an answer to a request of the server. Runs share a session, so its handshake is
checked and handed over in the context of the call that opened it, and each call that waited for it
still has its own. If the host refuses the handshake of one call, those that waited for it open a
session of their own, under their own guard. So they do if that call ends before the handshake
has: the handshake then ends with it. So they do too if a check is still pending when the
handshake reaches its 60 second limit and rejects at once as its signal aborts. If the handshake
fails for any other reason, or such a check rejects later, they fail with it. A refused message
fails its call and retires the session, as a lost reply does, and the next call opens another.

A call is answered by the message with its own ID, by the whole body of a status that is no success, or by
a JSON body that is longer than the connection reads. Anything else that ends it, such as a
`202 Accepted`, a redirect or a stream that closes first, is no answer.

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
same 60 seconds for the response headers, or 5 seconds for a cancellation, and never reads the
response body. A run whose signal aborts stops waiting for the handshake at once. Without a host that
guards the messages the handshake goes on, and a later run waits at most until those bounds before it
connects again. `close()` closes every session at once,
aborting a handshake or call still in progress, and resolves once no request is left on the network.
It lets a cancellation that is due leave first, so a server that does not answer one can hold it for
those 5 seconds.

Each message is sent once, over the [sender](../connections/README.md#sending-a-request) of its
session. A call whose reply is lost, or that is answered with a `421 Misdirected Request`, a
redirect, a 401 or any other status that carries no result, fails, and nothing sends it again: not
the client, the SDK or the session that replaces the retired one. Only a [listing](#discovery) is
asked again, as new messages.

A call takes the result for its own ID and nothing less: a whole JSON body, or a whole event with the
blank line that ends it. JSON or an event that breaks off fails the call. An event stream may end in
any way after the event with the result. A JSON body that only the close of the connection ends is
taken when it parses, since no part of a JSON object does.

## Discovery

Each run that names the connection asks the server for its tools, following every page up to the
SDK's limit of 64. More pages fail the listing. Nothing is cached between runs.

A listing changes nothing at the server, so it is the one thing that is asked again. If it breaks a
session that was open before it began, as one that a server started anew has forgotten, it is asked
once more, from the first page and over a new session. A page that the host refuses breaks the
session too. The host is asked about each message of the second try as of any other. An error answer
that leaves the session usable fails the listing at once. So does any failure on a session that the
listing opened itself or whose handshake it waited for, and any after its signal aborts or the
connection closes.

Each tool keeps its input schema as the SDK parsed it, which drops every own
`__proto__` key, and uses the foreign schema tier. It keeps the
server's description, or an empty one, cut to 4,096 characters, the most an inference task
accepts for a tool. A description is advisory text, so the cut never fails a run.

A tool whose listing has `annotations.readOnlyHint` set to the boolean `true` is published with
[`readOnly: true`](../core/README.md#tool-grants), so a trace marks its calls as reads. Any other
tool, with `readOnlyHint: false`, without the hint or without `annotations`, is published without
it, and no other annotation is read. The mark is the server's own claim and enforces nothing. A
hint that is not a boolean is one the SDK rejects, which fails the listing as below.

The connection leaves a tool out, so a binding to it fails the run as a missing tool, when:

- its name is not one segment of ASCII letters, digits, `_`, `-` and `.`, starting with a letter,
  digit, `_` or `-`, of at most 128 characters
- another tool on the server has the same name

The other tools of the server stay available. A page that the SDK itself rejects, such as a tool
whose input schema is not an object, fails the listing and the run as `unavailable`.

A listing that fails for a reason that can be told for sure rejects with the `ListingError` of
[`@quasit/connections`](../connections/README.md), whose `problem` is `unreachable`, `refused` for a 401
or 403, `timeout`, or `no_answer` if what answers the handshake does not speak MCP. It holds nothing that
the server wrote. Any other failure rejects as it came, and its text can repeat the credential.

Listing does not compile schemas. The engine compiles the schemas of each tool a run binds, so a
tool whose schema does not compile in the foreign tier fails, as `unavailable`, only the runs that
bind it. A listing the engine cannot read at all, for example one whose schema nests thousands of
levels deep, fails the connection for that run as `unavailable`. A server can always make its own
connection unavailable.

The MCP specification (revision 2025-11-25, the default this SDK negotiates) says a tool schema
without `$schema` uses JSON Schema 2020-12. The connection publishes such a schema with
`"$schema": "https://json-schema.org/draft/2020-12/schema"` added, so validation follows that
dialect. A schema that declares `$schema` is published as given.

## Results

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

A result with `isError: true` fails the call with `tool` and reports the result's text blocks,
joined by newlines, with the secret replaced by `[redacted]` if the server echoed it and leading
white space removed, then cut to 1,024 characters, as a `ToolError` from `@quasit/core`. A secret split across adjacent text blocks
would survive that replacement, so such a result reports a fixed sentence and none of the server's
text, as does a result whose text is empty or only white space. The calling task reads the text
with `reportedError`, and the trace records it with the failed call when history captures the
call's output. Transport and protocol errors, and a tool with
an output schema that returns no structured content, fail the call with `tool` and no text.

## Secrets, timeouts and limits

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
  default. Aborting either closes its response stream and sends the server one cancellation, if the
  request was written and had not ended. It is sent even if the session closes right after the abort.
  An aborted `initialize` sends none, as the protocol asks. The host is not asked about a cancellation,
  which begins nothing.
  A response stream also closes as soon as its result arrives, even if the server leaves it open.
- Each HTTP response body is capped at 4 MiB (4,194,304 bytes), room for a 1 MiB result sent both
  as structured content and as text. Past the cap the call fails and the session is retired. The
  engine then charges the result against the run's byte budget.
