import { setTimeout as sleep } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { manifest, yearly } from "../support/pull-workspace.js";
import { checked, publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";
import { workflow, workflowId } from "../support/trigger-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/**
 * A write to the namespace in `held` waits until `release` is called, and `reached` resolves once one has. A write to
 * the namespace in `failing` rejects.
 */
const hold = vi.hoisted(() => ({
  held: undefined as string | undefined,
  failing: undefined as string | undefined,
  reached: Promise.withResolvers<undefined>(),
  release: Promise.withResolvers<undefined>(),
}));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryKeyValueStore() {
      const store = actual.inMemoryKeyValueStore();
      hold.failing = undefined;
      return {
        ...store,
        async set(...args: Parameters<typeof store.set>) {
          if (args[0] === hold.failing) throw new Error("The database is down");
          if (args[0] === hold.held) {
            hold.held = undefined;
            hold.reached.resolve(undefined);
            await hold.release.promise;
          }
          return store.set(...args);
        },
      };
    },
  };
});

/** Hold the next write to `namespace`, run `first` until it reaches it, then start `second`, and let both end. */
async function interleave<T, U>(namespace: string, first: () => Promise<T>, second: () => Promise<U>) {
  hold.held = namespace;
  hold.reached = Promise.withResolvers();
  hold.release = Promise.withResolvers();
  const one = first();
  await hold.reached.promise;
  const two = second();
  // Queued work cannot end while the first holds, so the wait only lets work that skipped the queue end first.
  await Promise.race([two, sleep(1000)]);
  hold.release.resolve(undefined);
  return Promise.all([one, two]);
}

/** `checked` with a task `daily` that a workflow could start. */
const files = {
  ...checked,
  "tasks/daily/task.yaml": manifest("", "{ type: object, properties: { items: { type: array } } }"),
  "tasks/daily/task.ts": "export default () => ({});\n",
};
const daily = workflow("daily", "daily", { source: "schedule", with: { cron: "0 0 1 1 *" } });
const noDaily = { "tasks/daily/task.yaml": null, "tasks/daily/task.ts": null };
const second = echoing("second");

test("a store that fails once the branch has moved refuses the publish as unavailable, and a pull deploys the commit", async () => {
  const p = await publishServer();
  const version = await p.draft("fix", second);
  hold.failing = "quasit/deployment";
  const answer = await p.publish("fix", version);
  expect([answer.status, answer.json]).toEqual([503, { code: "unavailable" }]);
  const to = p.branch();
  expect(git(p.root, "log", "-1", "--format=%P", to)).toBe(p.head);
  expect(p.seen("publish refused")).toEqual([
    {
      level: "error",
      msg: "publish refused",
      code: "unavailable",
      draft: "fix",
      from: p.head,
      to,
      reason:
        "The deployed commit could not be stored; refs/heads/main is at " +
        to.slice(0, 12) +
        ", one commit ahead of the deployed commit, which a pull deploys",
    },
  ]);
  expect([p.server.commit, (await call(p.port, "GET", "/commit")).json]).toEqual([
    p.head,
    expect.objectContaining({ commit: p.head }),
  ]);
  expect((await call(p.port, "GET", "/drafts/fix")).json).toMatchObject({ version });
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "first" } });
  hold.failing = undefined;
  const pulled = await call(p.port, "POST", "/pull", "");
  expect(pulled.json).toEqual({ commit: to, previous: p.head, changed: true });
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "second" } });
});

test("a pull made while a publish is storing its commit finds that commit deployed", async () => {
  const p = await publishServer();
  const version = await p.draft("fix", second);
  const [published, pulled] = await interleave(
    "quasit/deployment",
    () => p.publish("fix", version),
    () => call(p.port, "POST", "/pull", ""),
  );
  const to = p.branch();
  expect(published.json).toEqual({ commit: to, previous: p.head, draft: "fix" });
  expect(pulled.json).toEqual({ commit: to, previous: to, changed: false });
});

test("a publish made while a pull is storing a newer commit is refused as stale", async () => {
  const p = await publishServer();
  const version = await p.draft("fix", second);
  const to = await p.advance(echoing("other"));
  const [pulled, published] = await interleave(
    "quasit/deployment",
    () => call(p.port, "POST", "/pull", ""),
    () => p.publish("fix", version),
  );
  expect(pulled.json).toEqual({ commit: to, previous: p.head, changed: true });
  expect([published.status, published.json]).toEqual([409, { code: "stale", paths: ["tasks/echo/task.ts"] }]);
  expect([p.server.commit, p.branch()]).toEqual([to, to]);
});

/** Add the workflow `daily` to the settings stored first. */
const addDaily = (port: number) =>
  call(
    port,
    "PUT",
    "/settings",
    JSON.stringify({ version: 1, settings: { workflows: [yearly, daily], connections: {}, server: {} } }),
  );

test("a settings write made while a publish is storing its commit is checked against the tasks it publishes", async () => {
  const p = await publishServer(files);
  const version = await p.draft("fix", noDaily);
  const [published, written] = await interleave(
    "quasit/deployment",
    () => p.publish("fix", version),
    () => addDaily(p.port),
  );
  expect(published.status).toBe(200);
  expect([written.status, written.json]).toEqual([
    400,
    { code: "invalid", message: "Unknown task at /settings/workflows/1/task" },
  ]);
  expect((await call(p.port, "GET", "/settings")).json).toMatchObject({ version: 1, problems: [] });
});

test("a publish made while a settings write is storing its document is checked against the workflows it stores", async () => {
  const p = await publishServer(files);
  const version = await p.draft("fix", noDaily);
  const [written, published] = await interleave(
    "quasit/settings",
    () => addDaily(p.port),
    () => p.publish("fix", version),
  );
  expect(written.status).toBe(200);
  expect([published.status, published.json]).toEqual([
    422,
    { code: "rejected", message: `Workflow ${workflowId("daily")}: Unknown task at /settings/workflows/1/task` },
  ]);
  expect([p.server.commit, p.branch()]).toEqual([p.head, p.head]);
  expect((await call(p.port, "GET", "/settings")).json).toMatchObject({ version: 2, problems: [] });
});
