# @quasit/connections

`connectionsOf(value, env, drivers, base?)` builds the connections of an object that maps each name
to its entry and returns `{ sources, close }`. `drivers` maps each name an entry can give as
`driver` to the `ConnectionDriver` that builds it. [`@quasit/driver-http`](../driver-http/README.md) exports
`httpConnection` and [`@quasit/driver-mcp`](../driver-mcp/README.md) exports `mcpConnection` for the
host to register. Drivers read an entry with the exported `fields`, `baseUrl` and `credential`
helpers. A driver builds a connection without acquiring anything, such as a socket, timer, file or
process; the connection acquires what it needs when it is first used. A later entry can fail the
build, and then no connection is returned or closed. Pass `sources` to `createEngine` as [tool sources](../core/README.md#tool-sources)
and call `close()` after closing the engine. The host keeps the object and chooses the environment.
`base` is the object's JSON Pointer in what the host keeps, and every path an error names and every
path a driver is given starts with it.

```ts
import { connectionsOf } from '@quasit/connections';
import { createEngine } from '@quasit/core';
import { httpConnection } from '@quasit/driver-http';
import { mcpConnection } from '@quasit/driver-mcp';

const connections = connectionsOf(settings.connections, process.env, {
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
    "auth": { "header": "Authorization", "secret": "QUASIT_SECRET_TICKETS_TOKEN" }
  },
  "policy": {
    "driver": "mcp",
    "url": "https://policy.internal.example/mcp",
    "auth": { "header": "Authorization", "secret": "QUASIT_SECRET_POLICY_TOKEN" }
  }
}
```

Unknown keys and unregistered drivers fail the build. An unknown key is reported as
`Unknown field in <path>`, the path of the object that holds it, never by the key itself, which
could be anything. Each driver documents its own keys: [`http`](../driver-http/README.md) and
[`mcp`](../driver-mcp/README.md).

`secret` names the variable of `env` to read, and only a name that starts with `QUASIT_SECRET_`
and has at least one more letter, digit or underscore is accepted. Whoever writes an entry also
chooses where its secret is sent, so the prefix keeps every other variable of the environment from
being sent anywhere. Any other name is refused as
`Expected the name of an environment variable that starts with QUASIT_SECRET_ at <path>`, the
entry's `/auth/secret`, without quoting the name.

Each secret is read from `env` and its value sent verbatim as the named header. A missing or empty
variable fails the build with an error that names the variable and the connection. A value
that is not printable ASCII without leading or trailing spaces also fails, without quoting it.
Both throw a `SecretError`, whose `code` is `secret_missing` or `secret_invalid` and whose `path`
is the entry's `/auth/secret`, so a host can report the connection without failing.
The shared `credential` helper refuses `Content-Type` as the header for every driver that reads `auth`
with it, including `http` and `mcp`, because both the [`request` tool](../driver-http/README.md#the-request-tool)
and the MCP transport set it. [`mcp`](../driver-mcp/README.md) refuses further headers of its own.
