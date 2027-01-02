# Quasit

Quasit is a workflow engine for workflows written as code, built to replace an n8n instance. The server keeps the tasks, each with its source and its input and output schemas, and the settings: the connections to external systems and the workflows that start any of the tasks. A task is a tool with a contract, and it composes other tools by calling them.

A driver runs each tool. The `typescript` and `inference` task drivers run the saved tasks. The `http` and `mcp` connection drivers publish what an external system offers. The engine validates every call against its contract, enforces limits and records every call of a run in a trace. The server starts runs from its triggers, an HTTP API and a web page, and keeps all of it in Postgres.

The design is a draft. The [design](docs/DESIGN.md) describes the engine and the server, and also proposes OpenAPI connections, which do not exist yet. The [roadmap](docs/ROADMAP.md) orders the work to replace n8n and the checks for migrating workflows. The previous standalone worker, wire protocol, client SDK and n8n integration are available on [`archive/wire-v1`](https://github.com/wyvernzora/quasit/tree/archive/wire-v1).

## Setup

Use Node.js 24.24 or newer and Corepack from the repository root. Install scripts are disabled.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run build
```

To run the server in a container instead, see [Run in a container](packages/server/README.md#run-in-a-container).

## Quick start

The server needs a Postgres database of its own and a key, which encrypts the secrets and the runs in it. Start a database with Docker and make the key once:

```sh
docker run -d --name quasit-postgres -e POSTGRES_PASSWORD=<password> -p 127.0.0.1:5432:5432 postgres:19
(umask 077 && set -C && openssl rand -base64 32 >~/quasit.key)
```

After the build, start the server with both. Every later start needs the same key.

```sh
export DATABASE_URL=postgres://postgres:<password>@127.0.0.1:5432/postgres
export QUASIT_ENCRYPTION_KEY="$(cat ~/quasit.key)"
node packages/server/dist/main.js serve --api-port 8081
```

Once it logs `ready`, open the [web page](packages/web/README.md) at `http://127.0.0.1:8081/ui/`. It writes, tests and publishes tasks, changes the workflows and connections, and shows the runs. The port is on 127.0.0.1 only, and nothing asks for a login there.

An inference task also needs the credentials of a model provider, such as `OPENAI_API_KEY`. The [server](packages/server/README.md#run-the-server) describes the other options and variables.

## Packages

| Package                                                             | What it is                                                                   |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [`@quasit/core`](packages/core/README.md)                           | The engine: contracts, tool grants, run budgets and run history              |
| [`@quasit/catalog`](packages/catalog/README.md)                     | The form of a test case as a file, for the web page                          |
| [`@quasit/connections`](packages/connections/README.md)             | Builds connections into tool sources                                         |
| [`@quasit/driver-typescript`](packages/driver-typescript/README.md) | Task driver that runs TypeScript in a QuickJS sandbox                        |
| [`@quasit/driver-inference`](packages/driver-inference/README.md)   | Task driver that runs a prompt through Pi                                    |
| [`@quasit/driver-http`](packages/driver-http/README.md)             | Connection driver that publishes one HTTP `request` tool                     |
| [`@quasit/driver-mcp`](packages/driver-mcp/README.md)               | Connection driver that publishes the tools an MCP server lists               |
| [`@quasit/server`](packages/server/README.md)                       | The server: tasks, settings, runs, triggers and the HTTP API, `quasit serve` |
| [`@quasit/web`](packages/web/README.md)                             | The web page that the server serves                                          |
| [`@quasit/api`](packages/api/README.md)                             | The HTTP API's document, and the client generated from it                    |

## Development

Give each source file one responsibility. Keep package entry points to named re-exports and place tests for each behavior in the corresponding package’s `test/` directory. ESLint limits source files to 250 nonblank lines, functions to 40 lines, inline objects to three levels, and `new` expressions to 30 lines. Keep constants next to their consumer until at least two files import them. Run `corepack pnpm exec eslint . --fix` to format TypeScript and group imports.

The check needs a Postgres server, named by an admin URL in `QUASIT_TEST_DATABASE_URL`. Without it the database tests fail. Start a throwaway one with Docker:

```sh
docker run -d --name quasit-pg-test -e POSTGRES_PASSWORD=<password> -p 127.0.0.1:55432:5432 postgres:19
QUASIT_TEST_DATABASE_URL=postgres://postgres:<password>@127.0.0.1:55432/postgres corepack pnpm run check
docker rm -f quasit-pg-test
```

The command builds the workspace, runs Vitest and the retention test, and checks ESLint and Prettier. The database tests [create what they need](packages/server/README.md#tests) on that server and drop it afterwards. Tests use scripted Pi providers and simulated credential refreshes. They need no real provider credentials. The retention test runs in its own process (`corepack pnpm run test:retention`). It runs 3,000 jobs in a disposable directory, checks session cleanup and file creation, and samples heap after GC. It disables the scripted provider's simulated remote prompt cache.

Use `corepack pnpm --filter @quasit/driver-inference run build` for a focused build, `corepack pnpm run clean` to remove compiler outputs, and `corepack pnpm run format:write` to apply formatting. Run `corepack pnpm run hooks:install` to set this checkout's Git hooks path to `.githooks`.

## License

[MIT](LICENSE)
