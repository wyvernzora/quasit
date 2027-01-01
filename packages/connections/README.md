# @quasit/connections

`connectionsOf(value, secrets, drivers, base?)` builds the connections of an object that maps each name
to its entry and returns `{ sources, close }`. `drivers` maps each name an entry can give as
`driver` to the `ConnectionDriver` that builds it. [`@quasit/driver-http`](../driver-http/README.md) exports
`httpConnection` and [`@quasit/driver-mcp`](../driver-mcp/README.md) exports `mcpConnection` for the
host to register. Drivers read an entry with the exported `fields`, `baseUrl` and `credential`
helpers. A driver builds a connection without acquiring anything, such as a socket, timer, file or
process; the connection acquires what it needs when it is first used. A later entry can fail the
build, and then no connection is returned or closed. Pass `sources` to `createEngine` as [tool sources](../core/README.md#tool-sources)
and call `close()` after closing the engine. The host keeps the object and the secrets: `secrets` is
a `Secrets` function that answers a name with `{ value }`, or with the `SecretProblem` that keeps it
from giving one.
`base` is the object's JSON Pointer in what the host keeps, and every path an error names and every
path a driver is given starts with it.

```ts
import { connectionsOf } from '@quasit/connections';
import { createEngine } from '@quasit/core';
import { httpConnection } from '@quasit/driver-http';
import { mcpConnection } from '@quasit/driver-mcp';

const secrets = (name: string) =>
  name === 'tickets-token' ? { value: ticketsToken } : ('secret_missing' as const);
const connections = connectionsOf(settings.connections, secrets, {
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

## Sending a request

`requestSender()` gives a driver the client it sends with, and with it network connections that no
other driver shares. It returns `{ send, close }`.

- `send(url, { method, headers, body, signal })` sends one request, whose body is text or bytes, over
  HTTP/1.1 and answers a `Response` once the headers have arrived. It never sends a request twice,
  which Node's `fetch` does for `421 Misdirected Request`, and it never follows a redirect. It is a
  client over `node:http` and `node:https`, with no retry.
- The response's body arrives as it is read and is decoded from gzip, deflate, Brotli or zstd. It
  fails when it breaks off before the end that its length, its chunks or its compression declares. The
  headers are those the server sent, so a driver can see that a body has neither `Content-Length`
  nor a last `chunked` in `Transfer-Encoding`. Only the close of the connection ends such a body,
  and nothing tells a whole one from one that was cut.
- `signal` is the only deadline once a connection is made. A connection that is not made in 10
  seconds fails the request. Aborting ends a request that still waits for its connection, or the
  response, whichever it has come to.
- `send` takes two more arguments, a function that it calls once per request right before the first
  byte, and one that it waits for before that, once the connection is ready. See below.
- It rejects with an `UnansweredError` if the request was written and no usable answer came. After any
  other rejection of `send`, not a byte of the request was written.
- A connection is kept for the next request for up to 4 seconds.
- Without its own, a request carries `Accept: */*`, `Accept-Encoding: gzip` and `User-Agent: node`.
- The `Host` header and the name asked of a TLS server are those of the URL. A `Host` among `headers`
  is not sent. A request with an `Expect` or a `Trailer` fails before a connection is opened.
- `close()` resolves once every request sent has ended. Nothing can be sent after that, and `send`
  fails.

### Before each request

A host that has to decide at the last moment whether a request may leave gives a driver a `HandOff`,
such as `httpConnectionWith(handOff)` in place of `httpConnection`. The driver calls it with
`{ connection, method }` for every request it sends, its own handshakes included. The one exception is
the message of `mcp` that tells a server to give up a request that it has, which begins nothing.

- It runs after everything asynchronous: the connection is made and free, and the request is written
  as soon as it returns. It is synchronous, and its type refuses an `async` function.
- It refuses a request by a throw. An abort of the call's signal in it keeps the request from being
  sent too. A refused call fails as it does when the network does, and the task is not told what was thrown. Its connection,
  its listeners and its place among the calls in flight are released as for any other failure.
- It runs in the asynchronous context in which the driver was asked to send, so a host that runs
  a call inside an `AsyncLocalStorage` finds its call there.
- It cannot change the request, and it does not see the URL, the headers or the body.
- A request that ends while it waits for its connection is never handed over. One that was handed over
  and not refused counts as sent, whatever becomes of it: the end of the call is the first
  moment at which nothing more of it is on the network.

### Waiting for the host

A host that has to ask before it lets a request leave, such as its database, gives a driver a `Check`
too. It is awaited for each request, once the connection is ready and before the hand-over. A driver
makes all functions of one request with `guarding(connection, { handOff, check, outcome })`.

- The request waits with its connection reserved, and not a byte of it is written. That holds for a new
  connection, with its TLS handshake done, and for one that another request has used before.
- If the check rejects, if the hand-over throws, if the signal aborts or if the server closes the
  connection or speaks meanwhile, nothing is sent, now or later. The connection is closed, and
  the next request takes another.
- Once the check resolves, the signal and the connection are looked at, the request is handed over, both
  are looked at again and the request is written, with nothing else running in between.
- `check(request, signal)` and `handOff(request)` are given the same object, which no other request is
  given. A host pairs them by it: two requests can share their connection, method and signal.

### What becomes of a request

The error of a failed call does not say whether the server may have acted on it. A host that has to
know gives the driver an `Outcome` as well, which is told of each request by the object of its check.

- `answered(request)`: a whole answer has come, be it an error or longer than the driver reads. It is
  told before the call ends, and only of a message that expects a result, not of
  `notifications/initialized` or an answer to an MCP server. If such a message was handed over and its
  call fails without this, nobody knows whether the server acted on it.
- `ended(request)`: the request has no connection any more and can get none, which can be long after
  its call has ended. A sender tells it by the `onEnd` of a request.

## Entries

Each key names a connection and its tool namespace. Names contain only ASCII letters, digits,
underscores and hyphens; one that breaks the rule is reported as `Invalid connection name at /`,
without the name. An empty object yields no connections.

```json
{
  "tickets-api": {
    "driver": "http",
    "baseUrl": "https://tickets.internal.example/api",
    "auth": { "header": "Authorization", "secret": "tickets-token" }
  },
  "policy": {
    "driver": "mcp",
    "url": "https://policy.internal.example/mcp",
    "auth": { "header": "Authorization", "secret": "policy-token" }
  }
}
```

Unknown keys and unregistered drivers fail the build. An unknown key is reported as
`Unknown field in <path>`, the path of the object that holds it, never by the key itself, which
could be anything. Each driver documents its own keys: [`http`](../driver-http/README.md) and
[`mcp`](../driver-mcp/README.md).

`secret` names a secret the host keeps: 1 to 64 ASCII letters, digits, underscores and hyphens,
which the exported `isSecretName` checks. Any other name is refused as
`Expected a secret name of 1 to 64 of A-Z a-z 0-9 _ - at <path>`, the entry's `/auth/secret`,
without quoting the name, which could be a value pasted in its place.

Each secret is looked up once, when the entry is built, and its value sent verbatim as the named
header. The host checks a value when it is set, with the exported `isHeaderValue`: printable ASCII
without leading or trailing spaces. A lookup that answers a problem fails the build with a
`SecretError` whose `path` is the entry's `/auth/secret`, so a host can report the connection
without failing. Its `code` is the problem, and its message names the secret and the connection,
such as `Secret tickets-token for connection tickets-api is not set`:

| `code`              | The host                        |
| ------------------- | ------------------------------- |
| `secret_missing`    | holds no value under the name   |
| `secret_unreadable` | holds a value it cannot decrypt |
| `secrets_off`       | keeps no secrets                |

The shared `credential` helper refuses `Content-Type` as the header for every driver that reads `auth`
with it, including `http` and `mcp`, because both the [`request` tool](../driver-http/README.md#the-request-tool)
and the MCP transport set it. It refuses `Host` because the URL alone names the host. It refuses
`Connection`, `Keep-Alive`, `Transfer-Encoding` and `Upgrade` because the client sends them as given,
and the server, or whatever is between, would act on the credential. It refuses `Content-Length`
because the client sets it, and `Expect` and `Trailer` because the client fails a request with either. It
refuses `__proto__` because an object of headers cannot hold that name.
[`mcp`](../driver-mcp/README.md) refuses further headers of its own.
