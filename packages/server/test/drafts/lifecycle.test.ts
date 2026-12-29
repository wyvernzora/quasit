import { expect, test, vi } from "vitest";

import { openServer } from "@quasit/server";

import { call } from "../support/api-workspace.js";
import { draftServer } from "../support/drafts-workspace.js";
import { echoing, serveAt } from "../support/ref-workspace.js";
import { echo, fakeInference, serverWorkspace } from "../support/server-workspace.js";

// A server that runs a commit reads it at start-up, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const second = echoing("second");
const invalid = { code: "invalid", message: expect.any(String) as string };

/** The version an answer names. */
const versionOf = (got: { json: unknown }) => (got.json as { version: number }).version;

test("the draft is clean on a fresh store, written, reverted one file at a time and all at once, and each is logged", async () => {
  const { head, draft, write, logged } = await draftServer();
  expect(await draft("GET")).toEqual({ status: 200, json: { version: 0, base: head, overlay: {} } });
  const overlay = { ...second, "tasks/gone/task.yaml": null };
  const written = await write(0, overlay);
  const first = versionOf(written);
  expect(written).toEqual({ status: 200, json: { version: first, base: head } });
  expect(await draft("GET")).toEqual({ status: 200, json: { version: first, base: head, overlay } });
  const kept = { "tasks/gone/task.yaml": null };
  const one = versionOf(await write(first, kept));
  expect((await draft("GET")).json).toEqual({ version: one, base: head, overlay: kept });
  const reverted = await draft("DELETE");
  const all = versionOf(reverted);
  expect(reverted).toEqual({ status: 200, json: { version: all, base: head } });
  expect(await draft("GET")).toEqual({ status: 200, json: { version: all, base: head, overlay: {} } });
  expect([first > 0, one > first, all > one]).toEqual([true, true, true]);
  expect(logged("draft stored").map(({ version }) => version)).toEqual([first, one]);
  expect(logged("draft reverted")).toEqual([{ level: "info", msg: "draft reverted", version: all }]);
});

test("a write is refused 409 conflict unless it names the stored version", async () => {
  const { head, draft, write, logged } = await draftServer();
  expect(await write(1, second)).toEqual({ status: 409, json: { code: "conflict" } });
  const created = versionOf(await write(0, second));
  expect(await write(0, {})).toEqual({ status: 409, json: { code: "conflict" } });
  expect(await write(created + 1, {})).toEqual({ status: 409, json: { code: "conflict" } });
  const replaced = versionOf(await write(created, {}));
  expect(replaced).toBeGreaterThan(created);
  expect(await write(created, {})).toEqual({ status: 409, json: { code: "conflict" } });
  expect((await draft("GET")).json).toEqual({ version: replaced, base: head, overlay: {} });
  expect(logged("draft refused")).toHaveLength(4);
  expect(logged("draft refused")[0]).toEqual({
    level: "error",
    msg: "draft refused",
    code: "conflict",
    reason: "The version is not the one stored",
  });
});

test("a draft keeps the commit it was made on when a pull deploys a newer one, and a clean draft is on the newer", async () => {
  const { head, port, advance, draft, write } = await draftServer();
  const made = await write(0, second);
  expect(made).toMatchObject({ json: { base: head } });
  const newer = await advance("pulled");
  expect(await call(port, "POST", "/pull", "")).toMatchObject({ status: 200 });
  expect((await draft("GET")).json).toMatchObject({ base: head, overlay: second });
  const replaced = await write(versionOf(made), echoing("third"));
  expect(replaced).toMatchObject({ status: 200, json: { base: head } });
  expect(await draft("DELETE")).toMatchObject({ status: 200, json: { base: newer } });
  expect(await write(versionOf(await draft("GET")), second)).toMatchObject({ status: 200, json: { base: newer } });
});

test("a draft is stored on a commit whose files do not load", async () => {
  const { head, port, write } = await draftServer({}, { "tasks/bad/task.yaml": "description: Bad\n" });
  expect((await call(port, "GET", "/commit")).json).toMatchObject({ commit: head });
  expect(await write(0, { "tasks/bad/task.yaml": null })).toMatchObject({ status: 200, json: { base: head } });
});

test("an overlay the catalog refuses is 400 with its message and stores nothing; one that does not load is stored", async () => {
  const { draft, write, logged } = await draftServer();
  const refusals = [
    { "mounts.yaml": "x: 1\n" },
    { "tasks/echo/cases/one/task.yaml": "a: 1\n" },
    { "tasks/echo/task.yaml": "a\0b" },
  ];
  for (const overlay of refusals) {
    const got = await write(0, overlay);
    expect(got).toEqual({ status: 400, json: invalid });
    expect((got.json as { message: string }).message).toMatch(/^Overlay|^tasks\/|^mounts\.yaml/);
  }
  const outside = await write(0, { "mounts.yaml": "secret-text\n" });
  expect(JSON.stringify(outside.json)).not.toContain("secret-text");
  expect(logged("draft refused").map(entry => entry.code)).toEqual(Array(4).fill("invalid"));
  expect(JSON.stringify(logged("draft refused"))).not.toContain("secret-text");
  expect((await draft("GET")).json).toMatchObject({ version: 0, overlay: {} });
  const broken = { "tasks/echo/task.yaml": "description: [unclosed\n" };
  const stored = await write(0, broken);
  expect(stored).toMatchObject({ status: 200 });
  expect((await draft("GET")).json).toMatchObject({ version: versionOf(stored), overlay: broken });
});

test("the body is { version, overlay } and nothing else, with the rule named in the message", async () => {
  const { draft, logged } = await draftServer();
  const cases: [unknown, string][] = [
    ["[]", "body must be object"],
    ['{"version":0,"overlay":{},"extra":1}', "body must NOT have additional properties"],
    ['{"version":-1,"overlay":{}}', "body/version must be >= 0"],
    ['{"version":1.5,"overlay":{}}', "body/version must be integer"],
    ['{"overlay":{}}', "body must have required property 'version'"],
    ['{"version":0}', "body must have required property 'overlay'"],
    ['{"version":0,"overlay":[]}', "body/overlay must be object"],
    ['{"version":0,"overlay":{"tasks/echo/task.yaml":1}}', "body/overlay must be string,null"],
    ["not json", "body must be object"],
    ["", "must have required property 'body'"],
  ];
  for (const [body, message] of cases) {
    expect(await draft("PUT", body as string)).toEqual({ status: 400, json: { code: "invalid", message } });
  }
  expect(logged("draft refused")).toEqual(
    cases.map(([, reason]) => ({ level: "error", msg: "draft refused", code: "invalid", reason })),
  );
  expect((await draft("GET")).json).toMatchObject({ version: 0, overlay: {} });
});

test("each draft route refuses a foreign Host as 403 forbidden and leaves the draft as it is", async () => {
  const { port, draft, write } = await draftServer();
  await write(0, second);
  const before = await draft("GET");
  for (const [method, path, body] of [
    ["GET", "/draft"],
    ["PUT", "/draft", JSON.stringify({ version: versionOf(before), overlay: {} })],
    ["DELETE", "/draft"],
    ["POST", "/draft/publish", JSON.stringify({ version: versionOf(before), message: "m" })],
  ] as const) {
    const answer = await call(port, method, path, body, { host: "example.com" });
    expect([method, answer.status, answer.json]).toEqual([method, 403, { code: "forbidden" }]);
  }
  expect(await draft("GET")).toEqual(before);
});

test("a read and a revert, which take no parameter and no body, ignore a query string, and a revert its body", async () => {
  const { port, write } = await draftServer();
  const version = versionOf(await write(0, second));
  expect(await call(port, "GET", "/draft?version=x")).toMatchObject({
    status: 200,
    json: { version, overlay: second },
  });
  // Node's client declares no length for the body of a DELETE by itself.
  const reverted = await call(port, "DELETE", "/draft?version=x", "not json", { "content-length": "8" });
  expect(reverted.status).toBe(200);
  expect(versionOf(reverted)).toBeGreaterThan(version);
});

test("without --publish every draft route is 403 publish_off, and without --ref none exists", async () => {
  const off = await draftServer({ publish: false });
  for (const [method, body] of [
    ["GET"],
    ["PUT", JSON.stringify({ version: 0, overlay: {} })],
    ["PUT", "not json"],
    ["DELETE"],
  ] as const) {
    expect(await call(off.port, method, "/draft", body)).toMatchObject({ status: 403, json: { code: "publish_off" } });
  }
  const { port } = await serveAt(await serverWorkspace(echo));
  for (const [method, body] of [["GET"], ["PUT", JSON.stringify({ version: 0, overlay: {} })], ["DELETE"]] as const) {
    expect(await call(port, method, "/draft", body)).toMatchObject({ status: 404, json: { code: "not_found" } });
  }
});

test("other methods are 405 with Allow", async () => {
  const { port } = await draftServer();
  expect(await call(port, "POST", "/draft", "{}")).toMatchObject({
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
  await expect(opening).rejects.toThrow("--publish keeps a draft of a deployed commit, and a working tree has none");
});
