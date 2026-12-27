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
and the MCP transport set it. [`mcp`](../driver-mcp/README.md) refuses further headers of its own.
