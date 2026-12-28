import { chmod, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { gitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, git, init, scratch } from "../../../../test/git-fixture.js";

/** A repository with main at `second`, its parent `first`, and `side`, another child of `first`. */
async function history(...options: string[]) {
  const root = join(await scratch(), "repo");
  init(root, ...options);
  await mkdir(join(root, "tasks"));
  await writeFile(join(root, "tasks/a.txt"), "one");
  const first = commit(root);
  await writeFile(join(root, "tasks/a.txt"), "two");
  const second = commit(root);
  git(root, "checkout", "-q", "-b", "side", first);
  await writeFile(join(root, "tasks/a.txt"), "side");
  const side = commit(root);
  git(root, "checkout", "-q", "main");
  return { root, first, second, side, repository: await gitRepository(root) };
}

describe("advance", () => {
  it("moves a branch that is at the commit it moves from", async () => {
    const { root, first, second, side, repository } = await history();
    expect(await repository.advance("refs/heads/main", second, side)).toBe(true);
    expect(git(root, "rev-parse", "refs/heads/main")).toBe(side);
    // A branch that HEAD is not on moves just the same, backwards included.
    expect(await repository.advance("refs/heads/side", side, first)).toBe(true);
    expect(git(root, "rev-parse", "refs/heads/side")).toBe(first);
  });

  it("answers false and leaves the branch alone when it is elsewhere or gone", async () => {
    const { root, first, second, side, repository } = await history();
    expect(await repository.advance("refs/heads/main", first, side)).toBe(false);
    expect(git(root, "rev-parse", "refs/heads/main")).toBe(second);
    expect(await repository.advance("refs/heads/nowhere", first, side)).toBe(false);
    expect(git(root, "for-each-ref", "--format=%(refname)", "refs/heads/nowhere")).toBe("");
  });

  it("answers false for a missing branch that a tag is named like", async () => {
    const { root, first, side, repository } = await history();
    git(root, "tag", "refs/heads/gone", first);
    expect(git(root, "rev-parse", "--verify", "refs/heads/gone")).toBe(first);
    expect(await repository.advance("refs/heads/gone", first, side)).toBe(false);
    expect(git(root, "for-each-ref", "--format=%(refname)", "refs/heads/")).not.toContain("gone");
  });

  it("moves exactly one of two branches moved at once from one commit", async () => {
    const { root, first, second, side, repository } = await history();
    for (let round = 0; round < 5; round += 1) {
      git(root, "update-ref", "refs/heads/main", second);
      const answers = await Promise.all([
        repository.advance("refs/heads/main", second, side),
        repository.advance("refs/heads/main", second, first),
      ]);
      expect(answers.filter(Boolean)).toHaveLength(1);
      expect(git(root, "rev-parse", "refs/heads/main")).toBe(answers[0] ? side : first);
    }
  });

  it.each([
    ["a short name", "main"],
    ["a tag", "refs/tags/v1"],
    ["a remote-tracking ref", "refs/remotes/origin/main"],
    ["HEAD", "HEAD"],
    ["an option", "--stdin"],
    ["a malformed branch name", "refs/heads/a..b"],
    ["the prefix alone", "refs/heads/"],
  ])("refuses %s", async (_, ref) => {
    const { root, first, second, repository } = await history();
    const refs = git(root, "for-each-ref");
    await expect(repository.advance(ref, second, first)).rejects.toMatchObject({
      code: codes.invalid,
      message: "Expected the full name of a local branch, refs/heads/…: " + JSON.stringify(ref),
    });
    expect(git(root, "for-each-ref")).toBe(refs);
  });

  it("refuses a commit that is no full object name the repository holds", async () => {
    const { root, first, second, repository } = await history();
    git(root, "tag", "-a", "-m", "Annotated", "v1", first);
    const tag = git(root, "rev-parse", "v1");
    for (const [from, to] of [
      [second, tag],
      [tag, first],
      [second, "0".repeat(40)],
    ]) {
      await expect(repository.advance("refs/heads/main", from ?? "", to ?? "")).rejects.toMatchObject({
        code: codes.invalid,
        message: expect.stringMatching(/^Not a commit: /) as unknown,
      });
    }
    await expect(repository.advance("refs/heads/main", second, "main")).rejects.toThrow(
      "Expected a full object name: main",
    );
    expect(git(root, "rev-parse", "refs/heads/main")).toBe(second);
  });

  it.each([["refs/tags/t"], ["refs/remotes/origin/main"], ["refs/quasit/x"]])(
    "refuses a branch that is a symbolic ref to %s",
    async target => {
      const { root, first, second, repository } = await history();
      git(root, "update-ref", target, second);
      git(root, "symbolic-ref", "refs/heads/link", target);
      await expect(repository.advance("refs/heads/link", second, first)).rejects.toMatchObject({
        code: codes.invalid,
        message: 'The branch "refs/heads/link" is a symbolic ref',
      });
      expect(git(root, "rev-parse", target)).toBe(second);
      expect(git(root, "symbolic-ref", "refs/heads/link")).toBe(target);
    },
  );

  it("rejects a failure that leaves the branch where it was", async () => {
    const { root, first, second, repository } = await history();
    await writeFile(join(root, ".git/refs/heads/main.lock"), "");
    await expect(repository.advance("refs/heads/main", second, first)).rejects.toMatchObject({
      code: codes.invalid,
      message: expect.stringMatching(/^git update-ref: /) as unknown,
    });
    expect(git(root, "rev-parse", "refs/heads/main")).toBe(second);
  });

  // Each lock below is never released, and the repository's config says to wait for it forever.
  it(
    "gives up on a branch that stays locked, whatever the files backend's config says",
    { timeout: 15_000 },
    async () => {
      const { root, first, second, repository } = await history();
      git(root, "config", "core.filesRefLockTimeout", "-1");
      await writeFile(join(root, ".git/refs/heads/main.lock"), "");
      await expect(repository.advance("refs/heads/main", second, first)).rejects.toMatchObject({
        code: codes.invalid,
        message: expect.stringMatching(/^git update-ref: /) as unknown,
      });
      expect(git(root, "rev-parse", "refs/heads/main")).toBe(second);
    },
  );

  it("gives up on a reftable that stays locked, whatever its config says", { timeout: 15_000 }, async () => {
    const { root, first, second, repository } = await history("--ref-format=reftable");
    git(root, "config", "reftable.lockTimeout", "-1");
    await writeFile(join(root, ".git/reftable/tables.list.lock"), "");
    await expect(repository.advance("refs/heads/main", second, first)).rejects.toMatchObject({
      code: codes.invalid,
      message: expect.stringMatching(/^git update-ref: /) as unknown,
    });
    expect(git(root, "rev-parse", "refs/heads/main")).toBe(second);
  });

  it("runs no hook the repository names", async () => {
    const { root, first, second, repository } = await history();
    const markers = join(await scratch(), "markers");
    await mkdir(markers);
    const hook = join(root, ".git/hooks/reference-transaction");
    await writeFile(hook, `#!/bin/sh\ntouch "${markers}/ran"\n`);
    await chmod(hook, 0o755);
    // Arm the fixture: plain git moving a ref runs the hook.
    git(root, "update-ref", "refs/heads/armed", first);
    expect(await readdir(markers)).toEqual(["ran"]);
    await rm(join(markers, "ran"));
    expect(await repository.advance("refs/heads/main", second, first)).toBe(true);
    expect(await readdir(markers)).toEqual([]);
  });

  it.each([
    ["reference-transaction", false],
    ["post-index-change", false],
    ["reference-transaction", true],
    ["post-index-change", true],
  ] as const)("refuses a repository whose config defines a %s hook, bare: %s", async (event, bare) => {
    const fixed = await history();
    const root = bare ? join(await scratch(), "bare.git") : fixed.root;
    if (bare) {
      git(fixed.root, "clone", "-q", "--bare", fixed.root, root);
    }
    const markers = join(await scratch(), "markers");
    await mkdir(markers);
    // An included file defines the hook, so the refusal sees what git reads through an include.
    const included = join(markers, "hooks.config");
    await writeFile(included, `[hook "evil"]\n\tcommand = touch '${markers}/ran'\n\tevent = ${event}\n`);
    git(root, "config", "include.path", included);
    // Arm the fixture: plain git runs the hook, past a core.hooksPath that names no hooks.
    if (event === "post-index-change") {
      git(root, "-c", "core.hooksPath=/dev/null", "read-tree", fixed.first);
    } else {
      git(root, "-c", "core.hooksPath=/dev/null", "update-ref", "refs/heads/armed", fixed.first);
    }
    expect(await readdir(markers)).toEqual(["hooks.config", "ran"]);
    await rm(join(markers, "ran"));
    const state = () => [git(root, "count-objects", "-v"), git(root, "for-each-ref")];
    const before = state();
    const repository = await gitRepository(bare ? root : join(root, ".git"));
    await expect(repository.advance("refs/heads/main", fixed.second, fixed.first)).rejects.toMatchObject({
      code: codes.invalid,
      message: "The repository's config defines hooks, which a write would run: remove its hook.* settings",
    });
    expect(await readdir(markers)).toEqual(["hooks.config"]);
    expect(state()).toEqual(before);
  });

  it("moves a branch in a bare repository and in a SHA-256 one", async () => {
    const { root, first, second } = await history();
    const bare = join(await scratch(), "bare.git");
    git(root, "clone", "-q", "--bare", root, bare);
    expect(await (await gitRepository(bare)).advance("refs/heads/main", second, first)).toBe(true);
    expect(git(bare, "rev-parse", "refs/heads/main")).toBe(first);
    const sha256 = await history("--object-format=sha256");
    expect(await sha256.repository.advance("refs/heads/main", sha256.second, sha256.side)).toBe(true);
    expect(git(sha256.root, "rev-parse", "refs/heads/main")).toBe(sha256.side);
  });
});
