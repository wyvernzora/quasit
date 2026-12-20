# Route a support ticket offline

From the repository root, use Node.js 24 and Corepack.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run build
cd examples/tickets
quasit() { node ../../packages/cli/dist/main.js "$@"; }
quasit demo open
```

Keep this directory as your working directory. The CLI reads [tasks/](tasks)
and creates `history/<runId>/` here. Each command starts a fresh process.
The simulated ticket resets on every demo call. Only the run history persists.
No API key, provider account, database or server is needed.

| Command                         | Expected result                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| `quasit demo open`              | Routes to `orders`                                                                         |
| `quasit demo closed`            | Returns `closed` without inference or a write                                              |
| `quasit demo stale`             | Simulates a concurrent edit after the read. Returns `stale` and leaves the queue unchanged |
| `quasit demo missing-reference` | Routes to `review` because the order reference is missing                                  |

## Follow the decision

Copy the `runId` from the open ticket result. Use the `invocationId` of
`support/classify-message` in the tree for the last command.

```sh
quasit runs list
quasit runs show <runId>
quasit runs inspect <runId> <invocationId>
```

The open ticket produces this call tree.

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
answer. Look for one `validation` retry on the classifier. Its usage includes
all three attempts and appears once in the run total. The counts are simulated.

Inspect `support/get-ticket` to see the version. The capture policy replaces
the message and order reference with null and records their paths in
`redactedPaths`. Only `support/route-if-open` receives the write operation.
The host checks the ticket ID, version and open state before updating the
queue. Inspect its output for `applied: true` on the open run and
`applied: false` on the stale run.

A failed parent can have successful children. Check the write receipt before
retrying. Inspection reads [saved events](../../packages/history/README.md)
without executing any task. Keep the workspace private. The CLI grants the
local operator access to every run, and history has no automatic retention limit.
