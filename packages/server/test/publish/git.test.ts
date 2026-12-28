import { execFileSync } from "node:child_process";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { GitError } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { git, scratch } from "../../../../test/git-fixture.js";
import { publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** While set, reading a commit's tasks fails as a failed git command would, with this line. */
const reading = vi.hoisted(() => ({ fails: undefined as string | undefined }));
vi.mock("../../dist/workspace/commit.js", async original => {
  const actual = await original<typeof import("../../src/workspace/commit.js")>();
  return {
    ...actual,
    filesAt(...args: Parameters<typeof actual.filesAt>) {
      if (reading.fails !== undefined) return Promise.reject(new GitError(codes.invalid, reading.fails));
      return actual.filesAt(...args);
    },
  };
});

/** How a case breaks the repository: what git then prints, a part of it no answer may quote, and the repair. */
interface Broken {
  readonly logged: RegExp;
  readonly quoted: string;
  readonly repair: () => void;
}

/**
 * Publish a draft once `breaks` has broken the repository, and expect `422 rejected` with `sentence` alone: the answer
 * quotes nothing git printed while the log line does, and once repaired nothing has changed.
 */
async function refusedWith(sentence: string, breaks: (root: string, head: string) => Broken) {
  const p = await publishServer();
  const stored = await p.draft("fix", echoing("second"));
  const before = await p.snapshot();
  const broken = breaks(p.root, p.head);
  try {
    const answer = await p.publish("fix", stored);
    expect([answer.status, answer.json]).toEqual([422, { code: "rejected", message: sentence }]);
  } finally {
    broken.repair();
  }
  expect(await p.snapshot()).toEqual(before);
  const [line] = p.seen("publish refused");
  expect(line).toMatchObject({ code: "rejected", draft: "fix", from: p.head });
  expect(line?.reason).toMatch(broken.logged);
  expect(line?.reason).toContain(broken.quoted);
  expect(p.seen("published")).toEqual([]);
}

// Permissions do not bind root, who would write the objects anyway.
test.skipIf(process.getuid?.() === 0)("objects that cannot be written refuse the commit, quoting no path", async () => {
  await refusedWith("The commit could not be written", root => {
    const objects = join(root, ".git/objects");
    execFileSync("chmod", ["-R", "a-w", objects]);
    const repair = () => void execFileSync("chmod", ["-R", "u+w", objects]);
    return { logged: /^git hash-object: .*insufficient permission/, quoted: objects, repair };
  });
});

test("a config value git refuses is quoted by the log line alone", async () => {
  // git reads its config first when it resolves the branch.
  await refusedWith("The ref could not be resolved", root => {
    git(root, "config", "core.compression", "PRIVATE_CONFIG");
    const repair = () => void git(root, "config", "--unset", "core.compression");
    return { logged: /^git [a-z-]+: /, quoted: "PRIVATE_CONFIG", repair };
  });
});

test("a branch deleted behind the server refuses the publish, quoting nothing git printed", async () => {
  await refusedWith("The ref could not be resolved", (root, head) => {
    // Another ref keeps the deployed commit, so only the branch is gone.
    git(root, "update-ref", "refs/keep/deployed", head);
    git(root, "update-ref", "-d", "refs/heads/main");
    const repair = () => void git(root, "update-ref", "refs/heads/main", head);
    return { logged: /^Not a commit: "refs\/heads\/main": git rev-parse: /, quoted: "fatal", repair };
  });
});

test("a commit that cannot be read back refuses the publish, quoting nothing git printed", async () => {
  await refusedWith("The candidate could not be loaded", root => {
    reading.fails = "git ls-tree: fatal: cannot read " + root;
    const repair = () => void (reading.fails = undefined);
    return { logged: /^git ls-tree: /, quoted: root, repair };
  });
});

test("a branch that another writer holds locked refuses the publish as unavailable, and nothing changes", async () => {
  const p = await publishServer();
  const stored = await p.draft("fix", echoing("second"));
  const before = await p.snapshot();
  // A writer that died leaves its lock behind; moving the branch waits a second for it, then fails.
  const lock = join(p.root, ".git/refs/heads/main.lock");
  await writeFile(lock, "");
  try {
    const answer = await p.publish("fix", stored);
    expect([answer.status, answer.json]).toEqual([503, { code: "unavailable" }]);
  } finally {
    await rm(lock);
  }
  expect(await p.snapshot()).toEqual(before);
  const [line] = p.seen("publish refused");
  expect(line).toMatchObject({ code: "unavailable", draft: "fix", from: p.head });
  expect(line?.reason).toMatch(/^git update-ref: /);
  expect(p.seen("published")).toEqual([]);
});

test("a repository whose config defines a hook refuses the publish with the catalog's sentence, and runs nothing", async () => {
  const p = await publishServer();
  const stored = await p.draft("fix", echoing("second"));
  const before = await p.snapshot();
  const markers = join(await scratch(), "markers");
  await mkdir(markers);
  git(p.root, "config", "hook.evil.command", `touch '${markers}/ran'`);
  git(p.root, "config", "hook.evil.event", "reference-transaction");
  // Arm the fixture: plain git runs the hook, past a core.hooksPath that names no hooks.
  git(p.root, "-c", "core.hooksPath=/dev/null", "update-ref", "refs/heads/armed", p.head);
  expect(await readdir(markers)).toEqual(["ran"]);
  await rm(join(markers, "ran"));
  const answer = await p.publish("fix", stored);
  const sentence = "The repository's config defines hooks, which a write would run: remove its hook.* settings";
  expect([answer.status, answer.json]).toEqual([422, { code: "rejected", message: sentence }]);
  expect(await readdir(markers)).toEqual([]);
  expect(await p.snapshot()).toEqual(before);
  expect(p.seen("publish refused")).toMatchObject([{ code: "rejected", draft: "fix", reason: sentence }]);
});

test("a repository made shallow behind the server refuses the publish, naming no path", async () => {
  const p = await publishServer();
  const stored = await p.draft("fix", echoing("second"));
  const before = await p.snapshot();
  const shallow = join(p.root, ".git/shallow");
  await writeFile(shallow, p.head + "\n");
  try {
    const answer = await p.publish("fix", stored);
    const sentence =
      "The workspace is a shallow clone, and ancestry cannot be trusted in a shallow repository: the clone must be complete";
    expect([answer.status, answer.json]).toEqual([422, { code: "rejected", message: sentence }]);
  } finally {
    await rm(shallow);
  }
  expect(await p.snapshot()).toEqual(before);
  expect(p.seen("publish refused")).toMatchObject([{ code: "rejected", draft: "fix", from: p.head }]);
});
