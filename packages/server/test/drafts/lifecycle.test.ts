import { expect, onTestFinished, test, vi } from "vitest";

import { openServer } from "@quasit/server";

import { call } from "../support/api-workspace.js";
import { draftServer } from "../support/drafts-workspace.js";
import { echoing, serveAt } from "../support/ref-workspace.js";
import { echo, fakeInference, serverWorkspace } from "../support/server-workspace.js";

// A server that runs a commit reads it at start-up, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const second = echoing("second");
const invalid = { code: "invalid", message: expect.any(String) as string };

/** When a draft was created and last written, which these assertions do not pin. */
const times = { createdAt: expect.any(Number) as number, updatedAt: expect.any(Number) as number };

/** The version an answer names. */
const versionOf = (got: { json: unknown }) => (got.json as { version: number }).version;

test("a draft is created, read, listed, replaced and deleted, and each write is logged", async () => {
  const { head, draft, write, logged } = await draftServer();
  const overlay = { ...second, "tasks/gone/task.yaml": null };
  const created = await write("fix-echo", 0, overlay);
  expect(created).toEqual({
    status: 200,
    json: { name: "fix-echo", version: expect.any(Number) as number, base: head, ...times },
  });
  const first = versionOf(created);
  expect(first).toBeGreaterThan(0);
  const another = versionOf(await write("another", 0, {}));
  expect(another).toBeGreaterThan(first);
  expect(await draft("GET", "fix-echo")).toEqual({
    status: 200,
    json: { name: "fix-echo", version: first, base: head, ...times, overlay },
  });
  const paths = ["tasks/echo/task.ts", "tasks/echo/task.yaml", "tasks/gone/task.yaml"];
  expect(await draft("GET")).toEqual({
    status: 200,
    json: {
      drafts: [
        { name: "another", version: another, base: head, ...times, paths: [] },
        { name: "fix-echo", version: first, base: head, ...times, paths },
      ],
    },
  });
  const replaced = { "tasks/echo/task.ts": second["tasks/echo/task.ts"] };
  const replacing = await write("fix-echo", first, replaced);
  expect(replacing).toMatchObject({ status: 200, json: { name: "fix-echo", base: head } });
  const latest = versionOf(replacing);
  expect(latest).toBeGreaterThan(another);
  expect((await draft("GET", "fix-echo")).json).toEqual({
    name: "fix-echo",
    version: latest,
    base: head,
    ...times,
    overlay: replaced,
  });
  expect(await draft("DELETE", "fix-echo")).toEqual({ status: 200, json: {} });
  expect(await draft("GET", "fix-echo")).toEqual({ status: 404, json: { code: "not_found" } });
  expect(await draft("DELETE", "fix-echo")).toEqual({ status: 404, json: { code: "not_found" } });
  expect((await draft("GET")).json).toEqual({
    drafts: [{ name: "another", version: another, base: head, ...times, paths: [] }],
  });
  expect(logged("draft stored").map(({ name, version }) => [name, version])).toEqual([
    ["fix-echo", first],
    ["another", another],
    ["fix-echo", latest],
  ]);
  expect(logged("draft deleted")).toEqual([{ level: "info", msg: "draft deleted", name: "fix-echo" }]);
});

test("a draft keeps when it was created and when it was last written, and one created again starts anew", async () => {
  const { head, draft, write } = await draftServer();
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const at = (time: string) => Date.parse("2027-01-01T" + time + "Z");
  vi.setSystemTime(at("08:00:00"));
  const created = await write("d", 0, second);
  const made = { createdAt: at("08:00:00"), updatedAt: at("08:00:00") };
  expect(created.json).toEqual({ name: "d", version: versionOf(created), base: head, ...made });
  vi.setSystemTime(at("09:30:00"));
  const replaced = await write("d", versionOf(created), {});
  const moved = { createdAt: at("08:00:00"), updatedAt: at("09:30:00") };
  const version = versionOf(replaced);
  expect(replaced.json).toEqual({ name: "d", version, base: head, ...moved });
  expect((await draft("GET", "d")).json).toEqual({ name: "d", version, base: head, ...moved, overlay: {} });
  expect((await draft("GET")).json).toEqual({ drafts: [{ name: "d", version, base: head, ...moved, paths: [] }] });
  expect((await draft("DELETE", "d")).status).toBe(200);
  vi.setSystemTime(at("10:00:00"));
  const again = await write("d", 0, {});
  expect(again.json).toMatchObject({ createdAt: at("10:00:00"), updatedAt: at("10:00:00") });
});

test("a write is refused 409 conflict unless it names the stored version", async () => {
  const { head, draft, write, logged } = await draftServer();
  expect(await write("missing", 1, second)).toEqual({ status: 409, json: { code: "conflict" } });
  const created = versionOf(await write("d", 0, second));
  expect(await write("d", 0, {})).toEqual({ status: 409, json: { code: "conflict" } });
  expect(await write("d", created + 1, {})).toEqual({ status: 409, json: { code: "conflict" } });
  const replaced = versionOf(await write("d", created, {}));
  expect(replaced).toBeGreaterThan(created);
  expect(await write("d", created, {})).toEqual({ status: 409, json: { code: "conflict" } });
  expect((await draft("GET", "d")).json).toEqual({ name: "d", version: replaced, base: head, ...times, overlay: {} });
  expect(await draft("GET", "missing")).toEqual({ status: 404, json: { code: "not_found" } });
  expect(logged("draft refused")).toHaveLength(4);
  expect(logged("draft refused")[0]).toEqual({
    level: "error",
    msg: "draft refused",
    code: "conflict",
    reason: "The version is not the one stored",
  });
});

test("a version is never given twice, so a write on a deleted draft's version does not replace its successor", async () => {
  const { draft, write } = await draftServer();
  const old = versionOf(await write("x", 0, second));
  expect(await draft("DELETE", "x")).toMatchObject({ status: 200 });
  // Another client creates the draft again, while the first still holds the deleted draft's version.
  const mine = { "tasks/echo/task.ts": echoing("mine")["tasks/echo/task.ts"] };
  const recreated = versionOf(await write("x", 0, mine));
  expect(recreated).toBeGreaterThan(old);
  expect(await write("x", old, {})).toEqual({ status: 409, json: { code: "conflict" } });
  expect((await draft("GET", "x")).json).toMatchObject({ version: recreated, overlay: mine });
});

test("a draft's base is the commit it was created on and does not move when a pull deploys a newer one", async () => {
  const { head, port, advance, draft, write } = await draftServer();
  const created = await write("old", 0, second);
  expect(created).toMatchObject({ json: { base: head } });
  const newer = await advance("pulled");
  expect(await call(port, "POST", "/pull", "")).toMatchObject({ status: 200 });
  expect((await call(port, "GET", "/commit")).json).toMatchObject({ commit: newer });
  expect(await write("old", versionOf(created), {})).toMatchObject({ status: 200, json: { name: "old", base: head } });
  expect(await write("new", 0, {})).toMatchObject({ status: 200, json: { name: "new", base: newer } });
  expect((await draft("GET", "old")).json).toMatchObject({ base: head });
});

test("a draft is stored on a commit whose files do not load", async () => {
  const { head, port, write } = await draftServer({}, { "tasks/bad/task.yaml": "description: Bad\n" });
  expect((await call(port, "GET", "/commit")).json).toMatchObject({ commit: head });
  expect(await write("repair", 0, { "tasks/bad/task.yaml": null })).toMatchObject({
    status: 200,
    json: { name: "repair", base: head },
  });
});

test("an overlay the catalog refuses is 400 with its message and stores nothing; one that does not load is stored", async () => {
  const { draft, write, logged } = await draftServer();
  const refusals = [
    { "mounts.yaml": "x: 1\n" },
    { "tasks/echo/cases/one/task.yaml": "a: 1\n" },
    { "tasks/echo/task.yaml": 1 },
    [],
  ];
  for (const overlay of refusals) {
    const got = await write("d", 0, overlay);
    expect(got).toEqual({ status: 400, json: invalid });
    expect((got.json as { message: string }).message).toMatch(/^Overlay|^tasks\/|^mounts\.yaml/);
  }
  const outside = await write("d", 0, { "mounts.yaml": "secret-text\n" });
  expect(JSON.stringify(outside.json)).not.toContain("secret-text");
  expect(logged("draft refused").map(entry => entry.code)).toEqual(Array(5).fill("invalid"));
  expect(JSON.stringify(logged("draft refused"))).not.toContain("secret-text");
  expect((await draft("GET")).json).toEqual({ drafts: [] });
  const broken = { "tasks/echo/task.yaml": "description: [unclosed\n" };
  const stored = await write("d", 0, broken);
  expect(stored).toMatchObject({ status: 200 });
  expect((await draft("GET", "d")).json).toMatchObject({ version: versionOf(stored), overlay: broken });
});

test("the body is { version, overlay } and nothing else, with the rule named in the message", async () => {
  const { draft } = await draftServer();
  const cases: [unknown, string][] = [
    ["[]", "Expected an object at /"],
    ['{"version":0,"overlay":{},"extra":1}', "Unknown field in /"],
    ['{"version":-1,"overlay":{}}', "Expected a nonnegative safe integer at /version"],
    ['{"version":1.5,"overlay":{}}', "Expected a nonnegative safe integer at /version"],
    ['{"overlay":{}}', "Expected a nonnegative safe integer at /version"],
    ['{"version":0}', "Overlay: Expected an object mapping each path to text or null"],
    ["not json", "Expected an object at /"],
  ];
  for (const [body, message] of cases)
    expect(await draft("PUT", "d", body as string)).toEqual({ status: 400, json: { code: "invalid", message } });
  expect((await draft("GET")).json).toEqual({ drafts: [] });
});

test("a name is 1 to 63 characters of a-z, 0-9 and -, not starting with -", async () => {
  const { draft, write } = await draftServer();
  const rule = "A draft name is 1 to 63 characters of a-z, 0-9 and -, and does not start with -";
  for (const name of ["-fix", "Fix", "fix_echo", "a".repeat(64), "fix%2Fecho", "%C3%A9", "%00"]) {
    expect(await write(name, 0, {})).toEqual({ status: 400, json: { code: "invalid", message: rule } });
    expect(await draft("GET", name)).toEqual({ status: 404, json: { code: "not_found" } });
    expect(await draft("DELETE", name)).toEqual({ status: 404, json: { code: "not_found" } });
  }
  for (const name of ["a", "0", "fix-echo-", "a".repeat(63)])
    expect(await write(name, 0, {})).toMatchObject({ status: 200, json: { name } });
  expect(await draft("PUT", "", "{}")).toMatchObject({ status: 404 });
});

test("the 65th draft is refused 413 limit, and a deletion makes room", async () => {
  const { draft, write, logged } = await draftServer();
  const versions: number[] = [];
  for (let i = 0; i < 64; i++) versions.push(versionOf(await write("d" + String(i), 0, {})));
  expect(versions.every(version => Number.isSafeInteger(version))).toBe(true);
  expect(await write("one-more", 0, {})).toEqual({ status: 413, json: { code: "limit" } });
  expect(logged("draft refused").at(-1)).toMatchObject({ code: "limit", reason: "At most 64 drafts are kept" });
  expect(await write("d0", versions[0] ?? 0, {})).toMatchObject({ status: 200 });
  expect(((await draft("GET")).json as { drafts: unknown[] }).drafts).toHaveLength(64);
  expect(await draft("DELETE", "d0")).toMatchObject({ status: 200 });
  expect(await write("one-more", 0, {})).toMatchObject({ status: 200 });
});

test("without --publish every drafts route is 403 publish_off, and without --ref none exists", async () => {
  const off = await draftServer({ publish: false });
  for (const [method, path, body] of [
    ["GET", "/drafts"],
    ["GET", "/drafts/d"],
    ["PUT", "/drafts/d", JSON.stringify({ version: 0, overlay: {} })],
    ["PUT", "/drafts/d", "not json"],
    ["DELETE", "/drafts/d"],
  ] as const)
    expect(await call(off.port, method, path, body)).toMatchObject({ status: 403, json: { code: "publish_off" } });
  expect(await call(off.port, "POST", "/drafts", "{}")).toMatchObject({ status: 405, headers: { allow: "GET, HEAD" } });
  const { port } = await serveAt(await serverWorkspace(echo));
  for (const [method, path, body] of [
    ["GET", "/drafts"],
    ["GET", "/drafts/d"],
    ["PUT", "/drafts/d", JSON.stringify({ version: 0, overlay: {} })],
    ["DELETE", "/drafts/d"],
  ] as const)
    expect(await call(port, method, path, body)).toMatchObject({ status: 404, json: { code: "not_found" } });
});

test("other methods are 405 with Allow", async () => {
  const { port } = await draftServer();
  expect(await call(port, "POST", "/drafts", "{}")).toMatchObject({ status: 405, headers: { allow: "GET, HEAD" } });
  expect(await call(port, "POST", "/drafts/d", "{}")).toMatchObject({
    status: 405,
    headers: { allow: "GET, HEAD, PUT, DELETE" },
  });
});

test("a server that reads a working tree refuses --publish at start-up", async () => {
  const opening = openServer({
    workspace: await serverWorkspace(echo),
    memory: true,
    publish: true,
    env: {},
    inference: () => Promise.resolve(fakeInference().driver),
  });
  await expect(opening).rejects.toThrow("--publish keeps drafts of a deployed commit, and a working tree has none");
});
