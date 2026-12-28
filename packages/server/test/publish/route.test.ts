import { expect, test, vi } from "vitest";

import { call } from "../support/api-workspace.js";
import { draftServer } from "../support/drafts-workspace.js";
import { checked, publishServer } from "../support/publish-workspace.js";
import { echoing, serveAt } from "../support/ref-workspace.js";
import { echo, serverWorkspace } from "../support/server-workspace.js";
import { named } from "../support/trigger-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const second = echoing("second");
const path = "/drafts/fix/publish";

test("the body is { version, message } and nothing else, read up to 64 KiB, with the rule named", async () => {
  const p = await publishServer();
  const version = await p.draft("fix", second);
  const refused = (message: string) => ({ status: 400, json: { code: "invalid", message } });
  const post = (body: string) => call(p.port, "POST", path, body);
  expect(await post("[]")).toMatchObject(refused("Expected an object at /"));
  expect(await post("{")).toMatchObject(refused("Expected an object at /"));
  expect(await post(JSON.stringify({ version, message: "m", overlay: {} }))).toMatchObject(
    refused("Unknown field in /"),
  );
  expect(await post(JSON.stringify({ message: "m" }))).toMatchObject(
    refused("Expected a nonnegative safe integer at /version"),
  );
  expect(await post(JSON.stringify({ version }))).toMatchObject(refused("Expected text at /message"));
  const long = JSON.stringify({ version, message: "m".repeat(65536) });
  expect(await post(long)).toMatchObject({ status: 413, json: { code: "limit" } });
  expect(await call(p.port, "POST", "/drafts/Fix/publish", JSON.stringify({ version, message: "m" }))).toMatchObject({
    status: 404,
    json: { code: "not_found" },
  });
  expect(await p.publish("none", 1)).toMatchObject({ status: 404, json: { code: "not_found" } });
  expect(await call(p.port, "GET", path)).toMatchObject({ status: 405, headers: { allow: "POST" } });
  expect(p.seen("publish refused").map(({ code, draft }) => [code, draft])).toEqual([
    ...Array.from({ length: 5 }, () => ["invalid", "fix"]),
    ["not_found", "none"],
  ]);
  expect(p.branch()).toBe(p.head);
  expect((await call(p.port, "GET", "/drafts/fix")).json).toMatchObject({ version });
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
  const version = await p.draft("fix", { "tasks/bad/task.yaml": null });
  const answer = await p.publish("fix", version);
  expect([answer.status, answer.json]).toEqual([200, { commit: p.branch(), previous: p.head, draft: "fix" }]);
  expect([p.server.commit, p.server.tasks, p.server.workflows]).toEqual([p.branch(), 3, 1]);
  expect((await call(p.port, "GET", "/settings")).json).toMatchObject({ problems: [] });
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "first" } });
});

test("no log line of a publish holds the text of a file, which only a refused check's answer quotes", async () => {
  const marker = "MARKER_5c1e9d";
  const p = await publishServer();
  // An undefined name and a literal type, which the check's diagnostics quote.
  const typed = `export default (input: object) => { const n: number = ${marker}; const s: "${marker}" = "x"; return { ...input, n, s }; };\n`;
  const refused = await p.publish("typed", await p.draft("typed", { "tasks/echo/task.ts": typed }));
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
  const broken = await p.publish("gone", await p.draft("gone", gone));
  expect(broken.json).toMatchObject({ code: "rejected", message: expect.stringMatching(/^Workflow /) as string });
  const published = await p.publish(
    "fix",
    await p.draft("fix", { "tasks/echo/task.ts": `// ${marker}\n` + second["tasks/echo/task.ts"] }),
  );
  expect(published.status).toBe(200);
  expect(p.seen("publish refused")).toHaveLength(2);
  expect(JSON.stringify([broken.json, published.json, p.entries])).not.toContain(marker);
});
