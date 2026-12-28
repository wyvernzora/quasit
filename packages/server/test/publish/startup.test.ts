import { expect, test, vi } from "vitest";

import { openServer } from "@quasit/server";

import { git } from "../../../../test/git-fixture.js";
import { echoing, repository } from "../support/ref-workspace.js";
import { fakeInference } from "../support/server-workspace.js";

// A server that runs a commit reads it at start-up, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const open = (workspace: string, ref: string) =>
  openServer({
    workspace,
    ref,
    memory: true,
    publish: true,
    env: {},
    inference: () => Promise.resolve(fakeInference().driver),
  });

test.each<[string, (root: string, head: string) => string]>([
  [
    "a tag",
    root => {
      git(root, "tag", "v1");
      return "v1";
    },
  ],
  ["an object name", (_, head) => head],
  [
    "a detached HEAD",
    root => {
      git(root, "checkout", "-q", "--detach");
      return "HEAD";
    },
  ],
])("--publish with --ref naming %s is refused at start-up", async (_, name) => {
  const { root, head } = await repository(echoing("first"));
  const ref = name(root, head);
  await expect(open(root, ref)).rejects.toMatchObject({
    code: "invalid",
    message: `--publish moves a branch, and --ref ${JSON.stringify(ref)} names none`,
  });
});

test("--publish with --ref HEAD on a branch starts on that branch's commit", async () => {
  const { root, head } = await repository(echoing("first"));
  const server = await open(root, "HEAD");
  try {
    expect(server.commit).toBe(head);
  } finally {
    await server.close({ graceMs: 0 });
  }
});
