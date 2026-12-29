# Quasit

Quasit is a workflow engine for workflows written as code, built to replace an n8n instance. A workspace holds tasks, each a `tasks/<name>/task.yaml` manifest with one implementation file; the server's settings hold the connections to external systems and the workflows that start any of its tasks. A task is a tool with a contract, and it composes other tools by calling them.

A driver runs each tool. The `typescript` and `inference` task drivers run what the workspace wrote. The `http` and `mcp` connection drivers publish what an external system offers. The engine validates every call against its contract, enforces limits and can record every call of a run in a trace. The server holds one engine for a workspace, starts runs from its triggers and an HTTP API, and keeps run history, and the secrets its connections send, in Postgres or in memory.

The design is a draft. The [design](docs/DESIGN.md) describes the engine and the server, and also proposes a web IDE and OpenAPI connections, which do not exist yet. The [roadmap](docs/ROADMAP.md) orders the work to replace n8n and the checks for migrating workflows. The previous standalone worker, wire protocol, client SDK and n8n integration are available on [`archive/wire-v1`](https://github.com/wyvernzora/quasit/tree/archive/wire-v1).

## Setup

Use Node.js 24 and Corepack from the repository root. Install scripts are disabled.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run build
```

To run the server in a container instead, see [Run in a container](packages/server/README.md#run-in-a-container).

## Quick start

After the build, serve a workspace with run history in memory and start a run through the API, which listens on 127.0.0.1 only. The [server](packages/server/README.md) describes the workspace layout, triggers and Postgres.

```sh
node packages/server/dist/main.js serve --workspace <path> --memory --api-port 8081
curl -s -X POST http://127.0.0.1:8081/runs -H 'content-type: application/json' \
  -d '{"task":"<task>","input":{}}'
curl -s http://127.0.0.1:8081/runs/<runId>
```

The first `curl` answers `{"runId":"..."}` with status `202`. The second returns the run, with its status, and every event of its trace.

The same port serves a [web page](packages/web/README.md) at `http://127.0.0.1:8081/ui/` that shows runs and their traces, edits, checks and test-runs the workspace's tasks, and switches workflows on and off.

The [tickets example](examples/tickets/README.md) routes a support ticket through TypeScript and inference tasks. Its inference task uses a scripted provider, so no API key, provider account or database is needed. It runs as tests of the server package.

## Packages

| Package                                                             | What it is                                                                  |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [`@quasit/core`](packages/core/README.md)                           | The engine: contracts, tool grants, run budgets, run history and inspection |
| [`@quasit/catalog`](packages/catalog/README.md)                     | Reads the tasks under a workspace's `tasks/`                                |
| [`@quasit/connections`](packages/connections/README.md)             | Builds connections into tool sources                                        |
| [`@quasit/driver-typescript`](packages/driver-typescript/README.md) | Task driver that runs `task.ts` in a QuickJS sandbox                        |
| [`@quasit/driver-inference`](packages/driver-inference/README.md)   | Task driver that runs a `task.md` prompt through Pi                         |
| [`@quasit/driver-http`](packages/driver-http/README.md)             | Connection driver that publishes one HTTP `request` tool                    |
| [`@quasit/driver-mcp`](packages/driver-mcp/README.md)               | Connection driver that publishes the tools an MCP server lists              |
| [`@quasit/store-postgres`](packages/store-postgres/README.md)       | Run and trigger stores on a Postgres server                                 |
| [`@quasit/server`](packages/server/README.md)                       | The `quasit serve` host that holds one engine for a workspace               |
| [`@quasit/client`](packages/client/README.md)                       | The command-line client of the server's HTTP API, such as `quasit list`     |
| [`@quasit/web`](packages/web/README.md)                             | The web page the server serves, a run viewer and a task editor              |
| [`@quasit/api`](packages/api/README.md)                             | The document of the server's HTTP API, which the server is held to          |

## Development

Give each source file one responsibility. Keep package entry points to named re-exports and place tests for each behavior in the corresponding package’s `test/` directory. ESLint limits source files to 250 nonblank lines, functions to 40 lines, inline objects to three levels, and `new` expressions to 30 lines. Keep constants next to their consumer until at least two files import them. Run `corepack pnpm exec eslint . --fix` to format TypeScript and group imports.

The check needs a Postgres server, named by an admin URL in `QUASIT_TEST_DATABASE_URL`. Without it the database tests fail. Start a throwaway one with Docker:

```sh
docker run -d --name quasit-pg-test -e POSTGRES_PASSWORD=<password> -p 127.0.0.1:55432:5432 postgres:19
QUASIT_TEST_DATABASE_URL=postgres://postgres:<password>@127.0.0.1:55432/postgres corepack pnpm run check
docker rm -f quasit-pg-test
```

The command builds the workspace, runs Vitest and the retention test, and checks ESLint and Prettier. The database tests [create what they need](packages/store-postgres/README.md#tests) on that server and drop it afterwards. Tests use scripted Pi providers and simulated credential refreshes. They need no real provider credentials. The retention test runs in its own process (`corepack pnpm run test:retention`). It runs 3,000 jobs in a disposable directory, checks session cleanup and file creation, and samples heap after GC. It disables the scripted provider's simulated remote prompt cache.

Use `corepack pnpm --filter @quasit/driver-inference run build` for a focused build, `corepack pnpm run clean` to remove compiler outputs, and `corepack pnpm run format:write` to apply formatting. Run `corepack pnpm run hooks:install` to set this checkout's Git hooks path to `.githooks`.

## License

[MIT](LICENSE)
