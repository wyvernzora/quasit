import { once } from "node:events";
import { createServer } from "node:net";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes, type KeyValueStore } from "@quasit/core";
import { openServer } from "@quasit/server";

import { commit } from "../../../../test/git-fixture.js";
import { echoing, repository, serveAt } from "../support/ref-workspace.js";
import { fakeInference, put } from "../support/server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

/** With `shared` set, every server keeps its key-value entries there, as servers on one database do. */
const kv = vi.hoisted(() => ({ shared: undefined as KeyValueStore | undefined }));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return { ...actual, inMemoryKeyValueStore: () => kv.shared ?? actual.inMemoryKeyValueStore() };
});

async function sharedStore() {
  const { inMemoryKeyValueStore } = await vi.importActual<typeof import("@quasit/core")>("@quasit/core");
  kv.shared = inMemoryKeyValueStore();
  return kv.shared;
}

const deployed = (store: KeyValueStore) => store.get("quasit/deployment", "commit");

test("a store without a deployed commit deploys the tip of the ref and stores it", async () => {
  kv.shared = undefined;
  const store = await sharedStore();
  const { root, head } = await repository(echoing("first"));
  const { server } = await serveAt(root, "main");
  expect(server.commit).toBe(head);
  await expect(deployed(store)).resolves.toEqual({ value: head });
});

test("a stored commit runs although the ref has moved since", async () => {
  const store = await sharedStore();
  const { root, head } = await repository(echoing("first"));
  await serveAt(root, "main");
  await put(root, echoing("second"));
  expect(commit(root)).not.toBe(head);
  const { server } = await serveAt(root, "main");
  expect(server.commit).toBe(head);
  await expect(server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "first" } });
  await expect(deployed(store)).resolves.toEqual({ value: head });
});

test.each([
  ["0123456789abcdef0123456789abcdef01234567", "The deployed commit 0123456789ab is not a commit in the repository"],
  [5, "The deployed commit in quasit/deployment is not an object name"],
])("a stored commit the repository does not hold, %s, fails start-up", async (value, message) => {
  const store = await sharedStore();
  await store.set("quasit/deployment", "commit", value);
  const { root } = await repository(echoing("first"));
  const fake = fakeInference();
  const open = vi.fn(() => Promise.resolve(fake.driver));
  const opened = openServer({ workspace: root, ref: "main", memory: true, env: {}, inference: open });
  await expect(opened).rejects.toMatchObject({ code: codes.invalid, message });
  expect(open).not.toHaveBeenCalled();
});

test.each([
  ["a branch name", () => "main"],
  ["an abbreviated commit name", (head: string) => head.slice(0, 7)],
])("a stored entry of %s, which the repository resolves, fails start-up", async (_, entry) => {
  const store = await sharedStore();
  const { root, head } = await repository(echoing("first"));
  const value = entry(head);
  await store.set("quasit/deployment", "commit", value);
  const { driver } = fakeInference();
  const opened = openServer({
    workspace: root,
    ref: "main",
    memory: true,
    env: {},
    inference: () => Promise.resolve(driver),
  });
  const message = `The deployed commit ${value} is not a commit in the repository`;
  await expect(opened).rejects.toMatchObject({ code: codes.invalid, message });
});

test("with --memory the store starts empty, so every start deploys the tip", async () => {
  kv.shared = undefined;
  const { root, head } = await repository(echoing("first"));
  expect((await serveAt(root, "main")).server.commit).toBe(head);
  await put(root, echoing("second"));
  const second = commit(root);
  const { server } = await serveAt(root, "main");
  expect(server.commit).toBe(second);
  await expect(server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "second" } });
});

test("a first start that fails late stores no deployed commit", async () => {
  const store = await sharedStore();
  const taken = createServer();
  onTestFinished(() => {
    taken.close();
  });
  taken.listen(0, "127.0.0.1");
  await once(taken, "listening");
  const { port } = taken.address() as { port: number };
  const { root } = await repository(echoing("first"));
  const fake = fakeInference();
  const opened = openServer({
    workspace: root,
    ref: "main",
    memory: true,
    env: {},
    apiPort: port,
    inference: () => Promise.resolve(fake.driver),
  });
  await expect(opened).rejects.toMatchObject({ code: "EADDRINUSE" });
  await expect(deployed(store)).resolves.toBeUndefined();
});

test("a deployed commit that cannot be stored fails start-up and releases what it opened", async () => {
  const store = await sharedStore();
  const down = new Error("The store is down");
  store.set = () => Promise.reject(down);
  const { root } = await repository(echoing("first"));
  const fake = fakeInference();
  const opened = openServer({
    workspace: root,
    ref: "main",
    memory: true,
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fake.driver),
  });
  await expect(opened).rejects.toBe(down);
  // The inference driver opens with the engine, so it was opened and closed again.
  expect(fake.closed).toBe(1);
});
