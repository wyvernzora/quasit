import { expect, test, vi } from "vitest";

import type { JsonObject } from "@quasit/core";

import { call } from "./api-workspace.js";
import { api, base, manifest, pullServer, pullSettings, yearly } from "./pull-workspace.js";
import { settingsFile } from "./server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** Store `connections` beside the base workflow over `version`. */
const put = (port: number, version: number, connections: JsonObject) =>
  call(port, "PUT", "/settings", JSON.stringify({ version, settings: { workflows: [yearly], connections } }));

const caller = {
  "tasks/call/task.yaml": manifest("tools: [{ alias: api, target: api/request }]\n"),
  "tasks/call/task.ts": "export default () => ({});\n",
};

test("removing a connection a deployed task binds is refused, and passes after a pull to a commit without it", async () => {
  const p = await pullServer({ ...base, ...caller });
  const refused = await put(p.port, 1, {});
  const message = "A deployed task binds a tool of the connection at /settings/connections/api";
  expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message }]);
  const renamed = await put(p.port, 1, { other: api });
  expect([renamed.status, renamed.json]).toEqual([400, { code: "invalid", message }]);
  await p.advance({}, ["tasks/call"]);
  expect((await p.pull()).json).toMatchObject({ changed: true, restart: false });
  const removed = await put(p.port, 1, {});
  expect([removed.status, (removed.json as JsonObject).version]).toEqual([200, 2]);
});

test.each([
  ["adds", base],
  ["changes", { ...base, "connections.yaml": "api: { driver: http, baseUrl: http://127.0.0.1:9 }\n" }],
])("a pull that %s connections.yaml asks for no restart and changes no connection", async (_, files) => {
  const p = await pullServer(files);
  const before = await call(p.port, "GET", "/contracts");
  const to = await p.advance({ "connections.yaml": "kv: { driver: nope }\nwiki: { driver: http, baseUrl: x }\n" });
  const pulled = await p.pull();
  expect([pulled.status, pulled.json]).toEqual([200, { commit: to, previous: p.head, changed: true, restart: false }]);
  const after = await call(p.port, "GET", "/contracts");
  const names = (answer: typeof after) => (answer.json as { tools: { name: string }[] }).tools.map(tool => tool.name);
  expect(names(after).filter(name => name.startsWith("api/") || name.startsWith("wiki/"))).toEqual(
    names(before).filter(name => name.startsWith("api/")),
  );
  expect((await call(p.port, "GET", "/settings")).json).toMatchObject({ version: 1, problems: [] });
});

test("a pull whose mount takes the name of a connection that is already broken is not refused", async () => {
  const broken = { api: { ...api, auth: { header: "Authorization", secret: "UNSET_TOKEN" } } };
  const p = await pullServer({ ...base, [settingsFile]: pullSettings(broken) });
  const mount = {
    "mounts.yaml": "api: { path: vendor/bundle }\n",
    "vendor/bundle/echo/task.yaml": manifest(),
    "vendor/bundle/echo/task.ts": "export default (input: object) => input;\n",
  };
  const to = await p.advance(mount);
  expect((await p.pull()).json).toMatchObject({ commit: to, changed: true });
  const problems = (await call(p.port, "GET", "/settings")).json as { problems: JsonObject[] };
  expect(problems.problems.map(problem => problem.code)).toEqual(["secret_missing"]);
  await expect(p.server.engine.invoke("api/echo", { a: 1 })).resolves.toMatchObject({ output: { a: 1 } });
});
