# Quasit

Read [README.md](README.md) for setup and [docs/DESIGN.md](docs/DESIGN.md) for the proposed behavior and acceptance tests. The design is a draft. Verify implementation status in the source.

- Use Node.js 24 and the pinned pnpm version through Corepack. Keep the single root lockfile. Dependency install scripts are disabled.
- Declare workspace dependencies with `workspace:*` and mirror them in TypeScript project references. Import other packages through their public entry points.
- Keep Pi inside `packages/runtime`. Keep n8n types and behavior inside `integrations/n8n`, which consumes the public client SDK.
- Keep provider credentials separate from disposable session state. Never use progress messages as structured results.
- Put Vitest specs under `test/` at the root or in the relevant package. Run `corepack pnpm run check` before handing back changes.
- Use Conventional Commits with an optional scope, such as `feat(client): add worker discovery`.
