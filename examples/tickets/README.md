# Route a support ticket offline

The [tasks/](tasks) here route a support ticket through TypeScript and inference
tasks. The ticket system they call is simulated in test code, and the classifier
uses a scripted provider, so no API key, provider account, database or ticket
system is needed. The example runs as tests of the server package. From the
repository root, use Node.js 24 and Corepack.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run build
corepack pnpm exec vitest run packages/server/test/tickets/
```

Each test copies `tasks/` to a temporary directory, so the example stays clean.
The simulated ticket starts fresh in every test.

| Ticket              | Expected result                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `open`              | Routes to `orders`                                                                         |
| `closed`            | Returns `closed` without inference or a write                                              |
| `stale`             | Simulates a concurrent edit after the read. Returns `stale` and leaves the queue unchanged |
| `missing-reference` | Routes to `review` because the order reference is missing                                  |

[tickets/server.test.ts](../../packages/server/test/tickets/server.test.ts) runs the
open and closed tickets through a server with history in memory. It publishes the
simulated ticket system from an MCP server as the `fixture` connection, starts the
run with `POST /runs` and reads it back with `GET /runs/<runId>`. The other tests
run the tasks on an engine directly, where the ticket system is a set of host tools.

## Check the types

Each TypeScript task imports its `Input`, `Output` and `Context` from
`./types.js`. The server generates them from the task's schemas and the
contracts of the tools it binds. They are not in the repository. The same test
file checks the example through `POST /check` against the `fixture` connection
and expects no diagnostics. To write the files next to the tasks, put that
connection in a settings file, such as this one, with the URL of a server that
publishes the three tools:

```yaml
connections:
  fixture: { driver: mcp, url: http://127.0.0.1:9100/mcp }
```

Then serve the example with it and run:

```sh
quasit serve --workspace examples/tickets --memory --settings settings.yaml --api-port 8081
quasit check --types examples/tickets
```

The root `tsc` and ESLint skip `examples/`, because the generated files are
absent there. `POST /check` type-checks the tasks instead.

## Follow the decision

The open ticket produces this call tree, which
[tickets/trace.test.ts](../../packages/server/test/tickets/trace.test.ts) checks.

```text
support/route-ticket                 TypeScript
├── support/get-ticket               TypeScript
│   └── fixture/get-ticket           host
├── support/classify-message         inference
│   └── support/look-up-policy       TypeScript
│       └── fixture/read-policy      host
└── support/route-if-open            TypeScript
    └── fixture/conditional-route    host
```

Pi uses a [scripted provider](../../packages/driver-inference/src/scripted.ts) that calls
`lookup`, submits an invalid category, then corrects it to `order`. This exercises
real tool dispatch and schema validation. The script always gives the same
answer. The classifier has one `validation` retry. Its usage includes
all three attempts and appears once in the run total. The counts are simulated.

`support/get-ticket` records the version. On the engine that
tickets/trace.test.ts runs, the capture policy replaces the message and order
reference with null and records their paths in `redactedPaths`. A server keeps
every field, so the run that tickets/server.test.ts reads through the API holds
the full message and order reference. Only `support/route-if-open` receives the
write operation.
The simulated ticket system checks the ticket ID, version and open state before
updating the queue. Its output is `applied: true` on the open run and
`applied: false` on the stale run.

A failed parent can have successful children. Check the write receipt before
retrying. Reading a run's events executes no task. A server grants every caller
of its API access to every run, and history has no automatic retention limit.
