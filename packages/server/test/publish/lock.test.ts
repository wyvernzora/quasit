import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import type { Publish } from "../../src/publish/gate.js";
import { call } from "../support/api-workspace.js";
import { publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** The publish of the server opened last, so a test can hand it a signal of its own. */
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

/**
 * What the next check does once it has been asked for: wait until the test releases it, or throw. A write to the
 * namespace `held` waits until the test releases it.
 */
const hold = vi.hoisted(() => ({
  check: undefined as "wait" | "throw" | undefined,
  held: undefined as string | undefined,
  fails: false,
  reached: Promise.withResolvers<undefined>(),
  release: Promise.withResolvers<undefined>(),
}));

/**
 * Make the next check, or the next write to `namespace`, wait until `release` resolves, at the latest at the end; a
 * held write then fails when `fails` is set.
 */
function holdNext(what: { check: "wait" } | { namespace: string; fails?: boolean }) {
  Object.assign(hold, { reached: Promise.withResolvers(), release: Promise.withResolvers(), fails: false });
  const { release } = hold;
  onTestFinished(() => {
    release.resolve(undefined);
  });
  if ("check" in what) {
    hold.check = "wait";
  } else {
    Object.assign(hold, { held: what.namespace, fails: what.fails ?? false });
  }
}

vi.mock("../../dist/check/workspace.js", async original => {
  const actual = await original<typeof import("../../src/check/workspace.js")>();
  return {
    ...actual,
    workspaceChecker(...args: Parameters<typeof actual.workspaceChecker>) {
      const check = actual.workspaceChecker(...args);
      return async (...request: Parameters<typeof check>) => {
        const mode = hold.check;
        hold.check = undefined;
        if (mode === "throw") {
          throw new Error("The check broke");
        }
        if (mode === "wait") {
          hold.reached.resolve(undefined);
          await hold.release.promise;
        }
        return check(...request);
      };
    },
  };
});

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
            if (hold.fails) {
              throw new Error("The store broke");
            }
          }
          return store.set(...args);
        },
      };
    },
  };
});

type Server = Awaited<ReturnType<typeof publishServer>>;

/** `answer`, or a failure once a wait no refused-at-once request comes near has passed. */
async function atOnce<T>(answer: Promise<T>) {
  const late = sleep(10_000).then(() => {
    throw new Error("The request waited instead of being refused at once");
  });
  return Promise.race([answer, late]);
}

/**
 * While the workspace is held: a write, a revert, a publish, a push and a pull are each refused at once as `workspace_busy`
 * and change nothing, and `GET /draft` still answers.
 */
async function refusedWhileHeld(p: Server, version: number) {
  const read = await atOnce(call(p.port, "GET", "/draft"));
  expect(read).toMatchObject({ status: 200, json: { version } });
  const before = { draft: read.json, branch: p.branch(), commit: p.server.commit };
  const busy = { status: 409, json: { code: "workspace_busy" } };
  const write = JSON.stringify({ version, overlay: echoing("third") });
  expect(await atOnce(call(p.port, "PUT", "/draft", write))).toMatchObject(busy);
  expect(await atOnce(call(p.port, "DELETE", "/draft"))).toMatchObject(busy);
  expect(await atOnce(p.publish(version))).toMatchObject(busy);
  expect(await atOnce(p.push(echoing("pushed")))).toMatchObject(busy);
  expect(await atOnce(call(p.port, "POST", "/pull", ""))).toMatchObject(busy);
  expect(await atOnce(p.read())).toEqual(before.draft);
  expect([p.branch(), p.server.commit]).toEqual([before.branch, before.commit]);
}

/** Whether the lock is free again: a write over the stored version is stored. */
async function writable(p: Server) {
  return (await p.draft(echoing("after"))) > 0;
}

test("while a publish runs its check, every write is refused at once, and the publish then goes through", async () => {
  const p = await publishServer();
  const version = await p.draft(echoing("second"));
  holdNext({ check: "wait" });
  const published = p.publish(version);
  await hold.reached.promise;
  await refusedWhileHeld(p, version);
  hold.release.resolve(undefined);
  expect((await published).json).toEqual({ commit: p.branch(), previous: p.head });
  expect(p.seen("draft refused").map(({ code }) => code)).toEqual(["workspace_busy", "workspace_busy"]);
  expect(await writable(p)).toBe(true);
});

test("while a publish stores the commit it deploys, every write is refused at once", async () => {
  const p = await publishServer();
  const version = await p.draft(echoing("second"));
  holdNext({ namespace: "quasit/deployment" });
  const published = p.publish(version);
  await hold.reached.promise;
  await refusedWhileHeld(p, version);
  hold.release.resolve(undefined);
  expect((await published).json).toEqual({ commit: p.branch(), previous: p.head });
  expect(await p.read()).toMatchObject({ overlay: {}, published: { version } });
});

test("while a pull runs, every write is refused at once, and the pull is not notified as refused", async () => {
  const p = await publishServer();
  const version = await p.draft(echoing("second"));
  const to = await p.advance({ "tasks/notify/task.ts": "export default (input: object) => input;\n" });
  holdNext({ namespace: "quasit/deployment" });
  const pulled = call(p.port, "POST", "/pull", "");
  await hold.reached.promise;
  await refusedWhileHeld(p, version);
  hold.release.resolve(undefined);
  expect((await pulled).json).toEqual({ commit: to, previous: p.head, changed: true });
  expect(p.seen("pull refused").map(({ code }) => code)).toEqual(["workspace_busy"]);
  expect(await writable(p)).toBe(true);
  // Shutdown waits for every notification sent, so none can still be on its way.
  await p.server.close({ graceMs: 0 });
  expect(p.entries.filter(entry => entry.event === "pull refused")).toEqual([]);
});

test.each([false, true])(
  "while a publish stores the clean draft, a write and a revert are refused at once, also when that store fails (%s)",
  async fails => {
    const p = await publishServer();
    const version = await p.draft(echoing("second"));
    holdNext({ namespace: "quasit/draft", fails });
    const published = p.publish(version);
    await hold.reached.promise;
    const busy = { status: 409, json: { code: "workspace_busy" } };
    const write = JSON.stringify({ version, overlay: echoing("third") });
    expect(await atOnce(call(p.port, "PUT", "/draft", write))).toMatchObject(busy);
    expect(await atOnce(call(p.port, "DELETE", "/draft"))).toMatchObject(busy);
    hold.release.resolve(undefined);
    expect((await published).status).toBe(200);
    const after = await p.read();
    expect(after).toMatchObject(
      fails ? { version, overlay: echoing("second") } : { version: version + 1, overlay: {} },
    );
    expect(p.seen("draft stored").length + p.seen("draft reverted").length).toBe(1);
  },
);

test("a publish whose check throws releases the lock", async () => {
  const p = await publishServer();
  const version = await p.draft(echoing("second"));
  hold.check = "throw";
  await expect(gates.last?.({ version, message: "Say second" }, new AbortController().signal)).rejects.toThrow(
    "The check broke",
  );
  expect(await writable(p)).toBe(true);
  expect((await p.publish(await p.draft(echoing("second")))).status).toBe(200);
});

test("a publish whose client goes away during its check releases the lock", async () => {
  const p = await publishServer();
  const version = await p.draft(echoing("second"));
  const client = new AbortController();
  holdNext({ check: "wait" });
  const published = gates.last?.({ version, message: "Say second" }, client.signal);
  await hold.reached.promise;
  client.abort();
  hold.release.resolve(undefined);
  await expect(published).rejects.toMatchObject({ code: "cancelled" });
  expect(p.branch()).toBe(p.head);
  expect(await writable(p)).toBe(true);
});
