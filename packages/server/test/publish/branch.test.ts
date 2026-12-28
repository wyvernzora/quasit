import { expect, test, vi } from "vitest";

import { openServer } from "@quasit/server";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { checked, publishServer } from "../support/publish-workspace.js";
import { echoing, repository } from "../support/ref-workspace.js";
import { fakeInference } from "../support/server-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** What runs once start-up has resolved the branch, while the stores open. */
const opening = vi.hoisted(() => ({ then: (): unknown => undefined }));
vi.mock("../../dist/server/stores.js", async original => {
  const actual = await original<typeof import("../../src/server/stores.js")>();
  return {
    ...actual,
    openStores(...args: Parameters<typeof actual.openStores>) {
      opening.then();
      return actual.openStores(...args);
    },
  };
});

/** A ref that names `main` at start-up: how the repository is made so, and how it then points at `other`. */
interface Pointing {
  readonly prepare: (root: string) => void;
  readonly repoint: (root: string) => void;
}

test.each<[string, Pointing]>([
  ["HEAD", { prepare: () => undefined, repoint: root => git(root, "symbolic-ref", "HEAD", "refs/heads/other") }],
  [
    "refs/live",
    {
      prepare: root => git(root, "symbolic-ref", "refs/live", "refs/heads/main"),
      repoint: root => git(root, "symbolic-ref", "refs/live", "refs/heads/other"),
    },
  ],
])(
  "once --ref %s points at another branch, pulls and publishes follow the branch of start-up",
  async (ref, pointing) => {
    const p = await publishServer(checked, { ref }, pointing.prepare);
    git(p.root, "checkout", "-q", "-b", "other");
    const descendant = await p.advance(echoing("other"));
    git(p.root, "checkout", "-q", "main");
    pointing.repoint(p.root);
    expect(git(p.root, "rev-parse", ref)).toBe(descendant);
    const pulled = await call(p.port, "POST", "/pull", "");
    expect([pulled.status, pulled.json]).toEqual([200, { commit: p.head, previous: p.head, changed: false }]);
    const answer = await p.publish("fix", await p.draft("fix", echoing("second")));
    expect(answer.status).toBe(200);
    const { commit } = answer.json as { commit: string };
    expect([p.branch(), git(p.root, "rev-parse", "refs/heads/other"), p.server.commit]).toEqual([
      commit,
      descendant,
      commit,
    ]);
  },
);

test("start-up runs the commit of the branch it resolved, though HEAD moves while the stores open", async () => {
  const { root, head } = await repository(echoing("first"));
  git(root, "branch", "other");
  git(root, "checkout", "-q", "other");
  git(root, "commit", "-q", "--allow-empty", "-m", "Ahead on other");
  git(root, "checkout", "-q", "main");
  opening.then = () => git(root, "symbolic-ref", "HEAD", "refs/heads/other");
  try {
    const server = await openServer({
      workspace: root,
      ref: "HEAD",
      memory: true,
      publish: true,
      env: {},
      inference: () => Promise.resolve(fakeInference().driver),
    });
    await server.close({ graceMs: 0 });
    expect(server.commit).toBe(head);
  } finally {
    opening.then = () => undefined;
  }
});
