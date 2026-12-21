# Quasit

Quasit is a workflow engine for workflows written as code, built to replace an n8n instance. A workspace holds tasks, each a `tasks/<name>/task.yaml` manifest with one implementation file, and a `connections.yaml` for external systems. A task is a tool with a contract, and it composes other tools by calling them.

A driver runs each tool. The `typescript` and `inference` task drivers run what the workspace wrote. The `http` and `mcp` connection drivers publish what an external system offers. The engine validates every call against its contract, enforces limits and can record every call of a run in a trace. The CLI runs a task from a workspace and shows recorded runs.

The design is a draft. The [design](docs/DESIGN.md) describes the engine and also proposes triggers, git versioning, a web IDE and OpenAPI connections, none of which exist yet. The [roadmap](docs/ROADMAP.md) orders the work to replace n8n and the checks for migrating workflows. The previous standalone worker, wire protocol, client SDK and n8n integration are available on [`archive/wire-v1`](https://github.com/wyvernzora/quasit/tree/archive/wire-v1).

## Setup

Use Node.js 24 and Corepack from the repository root. Install scripts are disabled.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run build
```

To run the server in a container instead, see [Run in a container](packages/server/README.md#run-in-a-container).

## Quick start

The [tickets example](examples/tickets/README.md) routes a support ticket through TypeScript and inference tasks. Its inference task uses a scripted provider, so no API key, provider account, database or server is needed. After the build, run it from the repository root and inspect the recorded run.

```sh
cd examples/tickets
quasit() { node ../../packages/cli/dist/main.js "$@"; }
quasit demo open
quasit runs list
quasit runs show <runId>
```

`demo open` prints the `runId` and the output `{"status":"routed","queue":"orders"}`. Pass that `runId` to `runs show`, which prints the call tree with each call's driver, status, retries and token usage. The walkthrough covers the other scenarios and `runs inspect`. The [CLI](packages/cli/README.md) describes `quasit run` for any task in a workspace.

## Packages

| Package                                                             | What it is                                                                  |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [`@quasit/core`](packages/core/README.md)                           | The engine: contracts, tool grants, run budgets, run history and inspection |
| [`@quasit/catalog`](packages/catalog/README.md)                     | Reads the tasks under a workspace's `tasks/`                                |
| [`@quasit/connections`](packages/connections/README.md)             | Loads `connections.yaml` into tool sources                                  |
| [`@quasit/driver-typescript`](packages/driver-typescript/README.md) | Task driver that runs `task.ts` in a QuickJS sandbox                        |
| [`@quasit/driver-inference`](packages/driver-inference/README.md)   | Task driver that runs a `task.md` prompt through Pi                         |
| [`@quasit/driver-http`](packages/driver-http/README.md)             | Connection driver that publishes one HTTP `request` tool                    |
| [`@quasit/driver-mcp`](packages/driver-mcp/README.md)               | Connection driver that publishes the tools an MCP server lists              |
| [`@quasit/history`](packages/history/README.md)                     | Run store that writes traces under `history/`                               |
| [`@quasit/store-postgres`](packages/store-postgres/README.md)       | Run and trigger stores on a Postgres server                                 |
| [`@quasit/server`](packages/server/README.md)                       | The long-lived host that holds one engine for a workspace                   |
| [`@quasit/cli`](packages/cli/README.md)                             | The `quasit` command: run a task, serve a workspace, inspect recorded runs  |

## Development

Give each source file one responsibility. Keep package entry points to named re-exports and place tests for each behavior in the corresponding package’s `test/` directory. ESLint limits source files to 100 nonblank lines, inline objects to three levels, and `new` expressions to 30 lines. Keep constants next to their consumer until at least two files import them. Run `corepack pnpm exec eslint . --fix` to format TypeScript and group imports.

```sh
corepack pnpm run check
```

The command builds the workspace, runs Vitest and the retention test, and checks ESLint and Prettier. Tests use scripted Pi providers and simulated credential refreshes. They need no real provider credentials. The retention test runs in its own process (`corepack pnpm run test:retention`). It runs 3,000 jobs in a disposable directory, checks session cleanup and file creation, and samples heap after GC. It disables the scripted provider's simulated remote prompt cache.

Use `corepack pnpm --filter @quasit/driver-inference run build` for a focused build, `corepack pnpm run clean` to remove compiler outputs, and `corepack pnpm run format:write` to apply formatting. Run `corepack pnpm run hooks:install` to set this checkout's Git hooks path to `.githooks`.

## License

[MIT](LICENSE)
