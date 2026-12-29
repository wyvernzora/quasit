import { Hono } from "hono";
import { expect, test, vi } from "vitest";

import { checkMaxBytes } from "../../src/check/route.js";
import { publishRoute } from "../../src/publish/route.js";
import { call } from "../support/api-workspace.js";
import { draftServer } from "../support/drafts-workspace.js";
import { checked, publishServer } from "../support/publish-workspace.js";
import { echoing, serveAt } from "../support/ref-workspace.js";
import { echo, serverWorkspace } from "../support/server-workspace.js";
import { named } from "../support/trigger-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const second = echoing("second");
const path = "/draft/publish";

test("the body is { version, message } or { overlay, message, base } and nothing else, with the rule named", async () => {
  const p = await publishServer();
  const version = await p.draft(second);
  const refused = (message: string) => ({ status: 400, json: { code: "invalid", message } });
  const post = (body: string) => call(p.port, "POST", path, body);
  expect(await post("[]")).toMatchObject(refused("body must be object"));
  expect(await post("{")).toMatchObject(refused("body must be object"));
  expect(await post("")).toMatchObject(refused("must have required property 'body'"));
  expect(await post(JSON.stringify({ version, message: "m", draft: "x" }))).toMatchObject(
    refused("body must NOT have additional properties"),
  );
  expect(await post(JSON.stringify({ version, message: "m", overlay: second, base: p.head }))).toMatchObject(
    refused("body must match exactly one schema in oneOf"),
  );
  expect(await post(JSON.stringify({ message: "m", overlay: second }))).toMatchObject(
    refused("body must have property base when property overlay is present"),
  );
  expect(await post(JSON.stringify({ message: "m", overlay: { "README.md": "x" }, base: p.head }))).toMatchObject({
    status: 400,
    json: { code: "invalid", message: expect.stringContaining('Overlay "README.md"') as unknown },
  });
  expect(await post(JSON.stringify({ message: "m" }))).toMatchObject(
    refused("body must have required property 'version'"),
  );
  expect(await post(JSON.stringify({ version }))).toMatchObject(refused("body must have required property 'message'"));
  expect(await call(p.port, "GET", path)).toMatchObject({ status: 405, headers: { allow: "POST" } });
  const lines = p.seen("publish refused");
  expect(lines).toHaveLength(9);
  for (const line of lines) {
    expect(line).toEqual({
      level: "error",
      msg: "publish refused",
      code: "invalid",
      from: p.head,
      reason: expect.any(String) as string,
    });
  }
  expect(lines[0]?.reason).toBe("body must be object");
  expect(p.branch()).toBe(p.head);
  expect(await p.read()).toMatchObject({ version });
});

test("a body is read up to the ceiling of a draft write, and one over it is 413 limit and publishes nothing", async () => {
  const app = new Hono();
  const publish = vi.fn(() => Promise.resolve({ commit: "b".repeat(40), previous: "a".repeat(40) }));
  publishRoute(app, { publish, commit: () => "a".repeat(40) }, vi.fn(), vi.fn());
  const headers = { host: "localhost", "content-type": "application/json" };
  const body = JSON.stringify({ message: "m", overlay: {}, base: "a".repeat(40) });
  const ask = async (bytes: number) =>
    (await app.request(path, { method: "POST", headers, body: body.padEnd(bytes) })).status;
  expect(await ask(checkMaxBytes + 1)).toBe(413);
  expect(publish).not.toHaveBeenCalled();
  expect(await ask(checkMaxBytes)).toBe(200);
  expect(publish).toHaveBeenCalledOnce();
});

test("without --publish the route is 403 publish_off, and without --ref it does not exist", async () => {
  const off = await draftServer({ publish: false });
  expect(await call(off.port, "POST", path, "{}")).toMatchObject({ status: 403, json: { code: "publish_off" } });
  const tree = await serveAt(await serverWorkspace(echo));
  expect(await call(tree.port, "POST", path, "{}")).toMatchObject({ status: 404, json: { code: "not_found" } });
});

test("a publish over a commit whose files do not load repairs it and starts the workflows that fit", async () => {
  const p = await publishServer({ ...checked, "tasks/bad/task.yaml": "description: Bad\n" });
  expect([p.server.tasks, p.seen("workflow broken")]).toEqual([
    0,
    [{ level: "error", msg: "workflow broken", ...named("yearly"), code: "unknown_task" }],
  ]);
  const version = await p.draft({ "tasks/bad/task.yaml": null });
  const answer = await p.publish(version);
  expect([answer.status, answer.json]).toEqual([200, { commit: p.branch(), previous: p.head }]);
  expect([p.server.commit, p.server.tasks, p.server.workflows]).toEqual([p.branch(), 3, 1]);
  expect((await call(p.port, "GET", "/settings")).json).toMatchObject({ problems: [] });
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "first" } });
});

test("no log line of a publish holds the text of a file, which only a refused check's answer quotes", async () => {
  const marker = "MARKER_5c1e9d";
  const p = await publishServer();
  // An undefined name and a literal type, which the check's diagnostics quote.
  const typed = `export default (input: object) => { const n: number = ${marker}; const s: "${marker}" = "x"; return { ...input, n, s }; };\n`;
  const refused = await p.publish(await p.draft({ "tasks/echo/task.ts": typed }));
  const quoted = [`Cannot find name '${marker}'.`, `Type '"x"' is not assignable to type '"${marker}"'.`];
  expect(refused.json).toMatchObject({
    code: "rejected",
    check: { diagnostics: quoted.map(message => ({ file: "tasks/echo/task.ts", message })) },
  });
  const gone = {
    "tasks/yearly/task.yaml": null,
    "tasks/yearly/task.ts": null,
    "tasks/echo/task.ts": `// ${marker}\n` + second["tasks/echo/task.ts"],
  };
  const broken = await p.publish(await p.draft(gone));
  expect(broken.json).toMatchObject({ code: "rejected", message: expect.stringMatching(/^Workflow /) as string });
  const published = await p.publish(
    await p.draft({ "tasks/echo/task.ts": `// ${marker}\n` + second["tasks/echo/task.ts"] }),
  );
  expect(published.status).toBe(200);
  expect(p.seen("publish refused")).toHaveLength(2);
  expect(JSON.stringify([broken.json, published.json, p.entries])).not.toContain(marker);
});
