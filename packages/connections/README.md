# @quasit/connections

`loadConnections(source, env, drivers)` parses the text of `connections.yaml` and returns
`{ sources, close }`. `drivers` maps each name an entry can give as `driver` to the
`ConnectionDriver` that builds it. [`@quasit/driver-http`](../driver-http/README.md) exports
`httpConnection` and [`@quasit/driver-mcp`](../driver-mcp/README.md) exports `mcpConnection` for the
host to register. Drivers read an entry with the exported `fields`, `baseUrl` and `credential`
helpers. A driver builds a connection without acquiring anything, such as a socket, timer, file or
process; the connection acquires what it needs when it is first used. A later entry can fail the
load, and then no connection is returned or closed. Pass `sources` to `createEngine` as [tool sources](../core/README.md#tool-sources)
and call `close()` after closing the engine. The host reads the file and chooses the environment.
`connectionsOf(value, env, drivers, base?)` does the same for an object already parsed, for a host
that keeps connections elsewhere. `base` is the object's JSON Pointer in what the host keeps, and
every path an error names and every path a driver is given starts with it.

```ts
import { readFile } from 'node:fs/promises';

import { loadConnections } from '@quasit/connections';
import { createEngine } from '@quasit/core';
import { httpConnection } from '@quasit/driver-http';
import { mcpConnection } from '@quasit/driver-mcp';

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
digits, underscores and hyphens; one that breaks the rule is reported as `Invalid connection name at /`,
without the name. An empty file, or one holding only comments, yields no connections.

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
unregistered drivers and duplicate keys fail the load. An unknown key is reported as
`Unknown field in <path>`, the path of the object that holds it, never by the key itself, which
could be anything. Each driver documents its own keys: [`http`](../driver-http/README.md) and
[`mcp`](../driver-mcp/README.md).

The loader reads each secret from `env` and sends its value verbatim as the named header. A missing
or empty variable fails the load with an error that names the variable and the connection. A value
that is not printable ASCII without leading or trailing spaces also fails, without quoting it.
The shared `credential` helper refuses `Content-Type` as the header for every driver that reads `auth`
with it, including `http` and `mcp`, because both the [`request` tool](../driver-http/README.md#the-request-tool)
and the MCP transport set it. [`mcp`](../driver-mcp/README.md) refuses further headers of its own.
