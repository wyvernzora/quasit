import { expect, test, vi } from "vitest";

import type { KeyValueStore } from "@quasit/core";

import type { Publish } from "../../src/publish/gate.js";
import { call } from "../support/api-workspace.js";
import { publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** The publish of the server opened last, so a test can ask for one without a request that shutdown would drop. */
const gates = vi.hoisted(() => ({ last: undefined as Publish | undefined }));

vi.mock("../../dist/publish/gate.js", async original => {
  const actual = await original<typeof import("../../src/publish/gate.js")>();
  return {
    ...actual,
    publishGate(...args: Parameters<typeof actual.publishGate>) {
      gates.last = actual.publishGate(...args);
      return gates.last;
    },
  };
});

/** While `on`, the next check waits, once it has been asked for, until the test releases it. */
const held = vi.hoisted(() => ({
  on: false,
  entered: Promise.withResolvers<undefined>(),
  release: Promise.withResolvers<undefined>(),
}));

vi.mock("../../dist/check/workspace.js", async original => {
  const actual = await original<typeof import("../../src/check/workspace.js")>();
  return {
    ...actual,
    workspaceChecker(...args: Parameters<typeof actual.workspaceChecker>) {
      const check = actual.workspaceChecker(...args);
      return async (...request: Parameters<typeof check>) => {
        if (held.on) {
          held.on = false;
          held.entered.resolve(undefined);
          await held.release.promise;
        }
        return check(...request);
      };
    },
  };
});

/** Every key-value store opened in memory, which holds the deployed commit. */
const memory = vi.hoisted(() => ({ stores: [] as KeyValueStore[] }));
vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryKeyValueStore() {
      const store = actual.inMemoryKeyValueStore();
      memory.stores.push(store);
      return store;
    },
  };
});

/** The deployed commit stored in the store opened last. */
const stored = async () => (await memory.stores.at(-1)?.get("quasit/deployment", "commit"))?.value;

const body = (version: number) => ({ version, message: "Say second" });

test("a publish asked for once shutdown has begun is refused as closed and reads nothing", async () => {
  const p = await publishServer();
  const version = await p.draft("fix", echoing("second"));
  const closing = p.server.close({ graceMs: 0 });
  const published = gates.last?.("fix", body(version), new AbortController().signal);
  await closing;
  await expect(published).resolves.toEqual({ code: "closed" });
  expect(p.seen("publish refused")).toEqual([
    {
      level: "error",
      msg: "publish refused",
      code: "closed",
      draft: "fix",
      from: p.head,
      reason: "The server is closing",
    },
  ]);
  expect(p.branch()).toBe(p.head);
});

test("a publish whose check is running when shutdown begins is refused as closed and moves nothing", async () => {
  const p = await publishServer();
  const version = await p.draft("fix", echoing("second"));
  Object.assign(held, { on: true, entered: Promise.withResolvers(), release: Promise.withResolvers() });
  const published = gates.last?.("fix", body(version), new AbortController().signal);
  await held.entered.promise;
  const closing = p.server.close({ graceMs: 0 });
  held.release.resolve(undefined);
  await closing;
  await expect(published).resolves.toEqual({ code: "closed" });
  const [line, ...more] = p.seen("publish refused");
  expect(more).toEqual([]);
  expect(line).toMatchObject({ code: "closed", draft: "fix", from: p.head, reason: "The server is closing" });
  expect(line?.to).toMatch(/^[0-9a-f]{40}$/);
  expect([p.server.commit, p.branch()]).toEqual([p.head, p.head]);
  expect(p.seen("published")).toEqual([]);
});

test("a draft written while its publish runs is kept at its new version", async () => {
  const p = await publishServer();
  const version = await p.draft("fix", echoing("second"));
  Object.assign(held, { on: true, entered: Promise.withResolvers(), release: Promise.withResolvers() });
  const published = gates.last?.("fix", body(version), new AbortController().signal);
  await held.entered.promise;
  const rewritten = await p.draft("fix", echoing("third"), version);
  held.release.resolve(undefined);
  const answer = await published;
  expect(answer).toEqual({ commit: p.branch(), previous: p.head, draft: "fix" });
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "second" } });
  expect((await call(p.port, "GET", "/drafts/fix")).json).toMatchObject({ version: rewritten, base: p.head });
});

test("a branch moved while the check runs refuses the publish as behind, and nothing is deployed", async () => {
  const p = await publishServer();
  const version = await p.draft("fix", echoing("second"));
  expect(await stored()).toBe(p.head);
  const before = await p.snapshot();
  Object.assign(held, { on: true, entered: Promise.withResolvers(), release: Promise.withResolvers() });
  const published = gates.last?.("fix", body(version), new AbortController().signal);
  await held.entered.promise;
  const moved = await p.advance(echoing("other"));
  held.release.resolve(undefined);
  await expect(published).resolves.toEqual({ code: "behind" });
  const [line, ...more] = p.seen("publish refused");
  expect(more).toEqual([]);
  expect(line).toMatchObject({ code: "behind", draft: "fix", from: p.head });
  expect(line?.to).toMatch(/^[0-9a-f]{40}$/);
  expect(await p.snapshot()).toEqual({ ...before, branch: moved });
  expect(await stored()).toBe(p.head);
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "first" } });
  expect(p.seen("published")).toEqual([]);
});
