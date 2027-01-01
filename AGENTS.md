# Quasit

Read [README.md](README.md) for setup and [docs/DESIGN.md](docs/DESIGN.md) for the proposed behavior and acceptance tests. The design is a draft. Verify implementation status in the source.

- Use Node.js 24 and the pinned pnpm version through Corepack. Keep the single root lockfile. Dependency install scripts are disabled.
- Declare workspace dependencies with `workspace:*` and mirror them in TypeScript project references. Import other packages through their public entry points.
- Keep Pi inside `packages/driver-inference`. The MVP runs on one host. The previous worker and n8n integration live on `archive/wire-v1`.
- Keep provider credentials separate from disposable session state. Never use progress messages as structured results.
- Use Conventional Commits with an optional scope, such as `feat(driver-inference): expose session usage`.
- Record an issue we decide to leave open in [docs/KNOWN-ISSUES.md](docs/KNOWN-ISSUES.md). Only a critical finding is fixed in the change that found it; the file's head says which are critical. Everything else goes there, common or not.

## Testing

- Put Vitest specs under `test/` at the root or in the relevant package.
- Write one test for each rule, at the lowest level that can break it, and one for each user journey at the top. In a table, keep one row for each kind of input and both sides of a limit.
- Do not test what a library, a type or the test of a caller already holds. Add a kill, a race or a combination only for a repeated write, a lost record, a permission or a secret.
- Use your judgment about which checks to run and when, based on the scope and risk of the change. For purely non-functional edits such as documentation, comments or formatting, skip the full suite.
- Mutation testing is optional for implementers and reviewers. Skip it for routine changes. Consider a targeted mutation when it is unclear whether a test would catch a specific high-risk failure, such as a repeated write, a race, a permission bypass or incorrect recovery. Treat suggested mutants as examples. Do not require one per test or repeat the same experiment on re-review unless the relevant behavior or assertion changed.
- PR branch pushes do not require a local full suite. CI runs it on the PR. Watch CI, fix failures and verify the updated PR passes.
- Require a passing `corepack pnpm run check` only before merging functional changes into `main` or pushing them directly to remote `main`. A local or CI result counts if it covers the exact tree that will land. If the tree changed, get a fresh result before landing.

## Code standard

Every package follows this standard, and `eslint.config.mjs` enforces its limits.

- Group `src/` into directories by area. A file does not repeat its directory's name. `test/` mirrors `src/`, and helpers shared by several tests go in `test/support/`.
- A function does one thing at one level of abstraction: it names steps or does one of them, not both.
- Keep functions to 40 lines, nesting depth 3, four parameters and complexity 10. More parameters mean an options object or a missing type.
- Give a file one subject. 250 non-blank lines is only a backstop.
- Let names document the code. Rename terse or coy names. Comment only a reason, an outside constraint or a trap, and keep it short.
- Write one assignment per line, never `const [a, b] = [x, y]`.
- Put braces on every `if`, `else`, `for` and `while` body.
