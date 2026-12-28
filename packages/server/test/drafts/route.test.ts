import { setImmediate } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import type { GitRepository } from "@quasit/catalog";
import { codes, type Engine, inMemoryKeyValueStore, inMemoryRunStore, runReader, type TaskCatalog } from "@quasit/core";

import { checkMaxBytes } from "../../src/check/route.js";
import { apiApp } from "../../src/api/app.js";
import { draftsKeeper } from "../../src/drafts/keeper.js";

const base = "a".repeat(40);

/** The API's app over stubs on a server that runs `base`, with drafts kept in `store` unless `publish` is false. */
function draftsApp(store = inMemoryKeyValueStore(), publish = true) {
  const tracked: Promise<void>[] = [];
  const app = apiApp(
    {
      engine: {} as Engine,
      tasks: {} as TaskCatalog,
      reader: runReader(inMemoryRunStore(), () => true),
      notifier: { send: vi.fn(), watch: vi.fn() },
      log: vi.fn(),
      track: work => tracked.push(work),
      maxBytes: () => 64,
      tokens: () => Promise.resolve([]),
      contracts: () => Promise.resolve({ tools: [], unreachable: [], unusable: [] }),
    },
    () => true,
    undefined,
    { repository: {} as GitRepository, commit: () => base, drafts: publish ? draftsKeeper(store) : undefined },
  );
  /** One request. A stream is sent without a length, as a chunked upload is, unless `length` declares one. */
  const ask = async (method: string, path: string, body?: string | ReadableStream, length?: number) => {
    const declared = length === undefined ? {} : { "content-length": String(length) };
    const headers = { host: "localhost:8080", "content-type": "application/json", ...declared };
    const stream = body instanceof ReadableStream && { duplex: "half" as const };
    const response = await app.request(path, { method, headers, ...(body !== undefined && { body }), ...stream });
    return [response.status, await response.json()] as const;
  };
  return { ask, tracked };
}

/** `text` as a stream of 64 KiB chunks, with the number of chunks read from it so far. */
function chunks(text: string) {
  const bytes = new TextEncoder().encode(text);
  const read = { count: 0 };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const start = read.count++ * 65536;
        if (start >= bytes.length) controller.close();
        else controller.enqueue(bytes.subarray(start, start + 65536));
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, read, length: bytes.length };
}

const write = JSON.stringify({ version: 0, overlay: {} });

test("without --publish a write is refused 403 publish_off before any of its body is read", async () => {
  const { ask } = draftsApp(inMemoryKeyValueStore(), false);
  for (const length of [undefined, write.length]) {
    const body = chunks(write);
    expect(await ask("PUT", "/drafts/d", body.stream, length)).toEqual([403, { code: "publish_off" }]);
    expect(body.read.count).toBe(0);
  }
});

test("a body over the ceiling POST /check reads is 413 limit, before any of it is read when it declares its length", async () => {
  const { ask } = draftsApp();
  const over = JSON.stringify({ version: 0, overlay: { "tasks/a/task.yaml": "x".repeat(checkMaxBytes) } });
  const declared = chunks(over);
  expect(await ask("PUT", "/drafts/d", declared.stream, declared.length)).toEqual([413, { code: codes.limit }]);
  expect(declared.read.count).toBe(0);
  const chunked = chunks(over);
  expect(await ask("PUT", "/drafts/d", chunked.stream)).toEqual([413, { code: codes.limit }]);
  expect(chunked.read.count).toBe(Math.ceil((checkMaxBytes + 1) / 65536));
  expect(await ask("GET", "/drafts")).toEqual([200, { drafts: [] }]);
});

test("a store that cannot be read or written is answered 503 unavailable", async () => {
  const store = inMemoryKeyValueStore();
  const { ask } = draftsApp(store);
  const lost = () => Promise.reject(new Error("connection terminated"));
  vi.spyOn(store, "set").mockImplementationOnce(lost);
  expect(await ask("PUT", "/drafts/d", write)).toEqual([503, { code: codes.unavailable }]);
  expect(await ask("GET", "/drafts")).toEqual([200, { drafts: [] }]);
  vi.spyOn(store, "get").mockImplementationOnce(lost);
  expect(await ask("PUT", "/drafts/d", write)).toEqual([503, { code: codes.unavailable }]);
  const [status, stored] = await ask("PUT", "/drafts/d", write);
  const times = { createdAt: expect.any(Number) as number, updatedAt: expect.any(Number) as number };
  expect([status, stored]).toEqual([200, { name: "d", version: expect.any(Number) as number, base, ...times }]);
  vi.spyOn(store, "get").mockImplementationOnce(lost);
  expect(await ask("GET", "/drafts/d")).toEqual([503, { code: codes.unavailable }]);
  vi.spyOn(store, "list").mockImplementationOnce(lost);
  expect(await ask("GET", "/drafts")).toEqual([503, { code: codes.unavailable }]);
  vi.spyOn(store, "delete").mockImplementationOnce(lost);
  expect(await ask("DELETE", "/drafts/d")).toEqual([503, { code: codes.unavailable }]);
  expect(await ask("GET", "/drafts/d")).toEqual([200, { ...(stored as object), overlay: {} }]);
});

test("of two writes made on one version exactly one applies, though both arrive before either reads the store", async () => {
  const store = inMemoryKeyValueStore();
  const { ask } = draftsApp(store);
  const [, created] = await ask("PUT", "/drafts/d", write);
  const { version } = created as { version: number };
  const gate = Promise.withResolvers<undefined>();
  const get = store.get.bind(store);
  const reads = vi.spyOn(store, "get").mockImplementation(async (namespace, key) => {
    await gate.promise;
    return get(namespace, key);
  });
  const replace = JSON.stringify({ version, overlay: {} });
  const first = ask("PUT", "/drafts/d", replace);
  await expect.poll(() => reads.mock.calls.length).toBe(1);
  // The second body is read to its end, one chunk and the pull that closes it, while the first write still waits.
  const body = chunks(replace);
  const second = ask("PUT", "/drafts/d", body.stream);
  await expect.poll(() => body.read.count).toBe(2);
  await setImmediate();
  gate.resolve(undefined);
  const answers = await Promise.all([first, second]);
  expect(answers.map(([status]) => status).sort()).toEqual([200, 409]);
  const [, replaced] = answers.find(([status]) => status === 200) ?? [];
  expect(replaced).toMatchObject({ version: expect.any(Number) as number });
  expect((replaced as { version: number }).version).toBeGreaterThan(version);
  expect(await ask("GET", "/drafts/d")).toEqual([200, { ...(replaced as object), overlay: {} }]);
});

/** Whether `promise` has settled once every callback already due has run. */
const settled = (promise: Promise<unknown>) =>
  Promise.race([promise.then(() => true), setImmediate().then(() => false)]);

test.each(["set", "delete"] as const)(
  "a write is tracked until the store's %s has answered, so shutdown waits for it",
  async method => {
    const store = inMemoryKeyValueStore();
    const { ask, tracked } = draftsApp(store);
    if (method === "delete") expect((await ask("PUT", "/drafts/d", write))[0]).toBe(200);
    const gate = Promise.withResolvers<undefined>();
    const original = store[method].bind(store) as (...args: unknown[]) => Promise<void>;
    const held = vi.spyOn(store, method).mockImplementation(async (...args: unknown[]) => {
      await gate.promise;
      return original(...args);
    });
    const answer = method === "set" ? ask("PUT", "/drafts/d", write) : ask("DELETE", "/drafts/d");
    await expect.poll(() => held.mock.calls.length).toBe(1);
    const work = tracked.at(-1);
    if (!work) throw new Error("Nothing was tracked");
    expect(await settled(work)).toBe(false);
    gate.resolve(undefined);
    expect((await answer)[0]).toBe(200);
    expect(await settled(work)).toBe(true);
  },
);
