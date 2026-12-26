import { setTimeout as sleep } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import { call } from "./api-workspace.js";
import { base, manifest, pullServer, until, yearly } from "./pull-workspace.js";
import { workflow } from "./trigger-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** A write to the namespace in `held` waits until `release` is called, and `reached` resolves once one has. */
const hold = vi.hoisted(() => ({
  held: undefined as string | undefined,
  reached: Promise.withResolvers<undefined>(),
  release: Promise.withResolvers<undefined>(),
}));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryKeyValueStore() {
      const store = actual.inMemoryKeyValueStore();
      return {
        ...store,
        async set(...args: Parameters<typeof store.set>) {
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

/** A task `daily` that a workflow could start, beside the base workspace. */
const files = {
  ...base,
  "tasks/daily/task.yaml": manifest("", "{ type: object, properties: { items: { type: array } } }"),
  "tasks/daily/task.ts": "export default () => ({});\n",
};
const daily = workflow("daily", "daily", { source: "schedule", with: { cron: "0 0 1 1 *" } });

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

test("a settings write made while a pull is storing its commit is checked against the tasks the pull deploys", async () => {
  const p = await pullServer(files);
  const to = await p.advance({}, ["tasks/daily"]);
  const put = () =>
    call(p.port, "PUT", "/settings", JSON.stringify({ version: 1, settings: { workflows: [yearly, daily] } }));
  const [pulled, written] = await interleave("quasit/deployment", () => p.pull(), put);
  expect(pulled.json).toMatchObject({ commit: to, changed: true });
  expect([written.status, written.json]).toEqual([
    400,
    { code: "invalid", message: "Unknown task at /settings/workflows/1/task" },
  ]);
  expect((await call(p.port, "GET", "/settings")).json).toMatchObject({ version: 1, problems: [] });
});

test("a pull made while a settings write is storing its document is checked against the workflows it stores", async () => {
  const p = await pullServer(files);
  await p.advance({}, ["tasks/daily"]);
  const put = () =>
    call(p.port, "PUT", "/settings", JSON.stringify({ version: 1, settings: { workflows: [yearly, daily] } }));
  const [written, pulled] = await interleave("quasit/settings", put, () => p.pull());
  expect(written.status).toBe(200);
  expect([pulled.status, pulled.json]).toEqual([422, { code: "rejected" }]);
  await until(() => p.seen("pull refused").length === 1);
  expect(p.seen("pull refused")[0]?.reason).toBe(
    `Workflow ${daily.id as string}: Unknown task at /settings/workflows/1/task`,
  );
  expect(p.server.commit).toBe(p.head);
  expect((await call(p.port, "GET", "/settings")).json).toMatchObject({ version: 2, problems: [] });
});
