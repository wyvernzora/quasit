# Quasit

Quasit is a headless agent runtime for unattended jobs. The design gives each job a disposable session and keeps structured results separate from progress messages.

This repository contains the TypeScript workspace and its build checks. The packages have empty entry points. The [design draft](docs/DESIGN.md) describes the proposed protocol, Pi runtime, worker, and n8n integration.

## Development

Use Node.js 24 with Corepack. Run these commands at the repository root.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run check
```

Corepack selects the pnpm version pinned in [package.json](package.json). The check builds all five packages, type-checks the tests, runs Vitest, and checks ESLint and Prettier. The smoke tests verify that workspace dependencies resolve to local builds. No provider credentials or running services are needed.

| Directory                              | Package            | Intended role                                     |
| -------------------------------------- | ------------------ | ------------------------------------------------- |
| [packages/protocol](packages/protocol) | `@quasit/protocol` | Wire schemas, methods, events, and errors         |
| [packages/client](packages/client)     | `@quasit/client`   | Public SDK and client tool callbacks              |
| [packages/runtime](packages/runtime)   | `@quasit/runtime`  | Pi sessions, tool dispatch, and output validation |
| [packages/worker](packages/worker)     | `@quasit/worker`   | RPC server and session ownership                  |
| [integrations/n8n](integrations/n8n)   | `n8n-nodes-quasit` | n8n adapter using the public SDK                  |

Use `corepack pnpm --filter @quasit/worker run build` to build one package and its dependencies. Each package emits JavaScript, declarations, and source maps into its own `dist/` directory. Run `corepack pnpm run clean` to remove compiler outputs.

Run `corepack pnpm run format:write` to apply formatting. To enable the Conventional Commits check in this checkout, run `corepack pnpm run hooks:install`. This sets the local Git `core.hooksPath` to `.githooks`.

## License

[MIT](LICENSE)
