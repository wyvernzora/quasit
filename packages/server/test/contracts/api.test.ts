import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import { connectionsOf } from "@quasit/connections";
import { type HostTool, inMemoryKeyValueStore, inMemoryLeaseStore } from "@quasit/core";
import { connectionDrivers, taskFormats } from "@quasit/server";

import { secretsOf } from "../../../connections/test/secrets.js";
import { connectMcp, serveMcp, text, type McpTool } from "../../../driver-mcp/test/mcp-server.js";
import { secret, serve } from "../../../driver-mcp/test/server.js";
import { commit } from "../../../../test/git-fixture.js";
import { keyValueTools } from "../../src/engine/tools/key-value.js";
import { leaseTools } from "../../src/engine/tools/lease.js";
import { parseYaml } from "../../src/settings/parse-yaml.js";
import { apiServer, call, runs } from "../support/api-workspace.js";
import { echoing, repository, serveAt } from "../support/ref-workspace.js";
import { connectionSettings, echo, inference, put, settingsFile } from "../support/server-workspace.js";

// A TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const typescript = (description: string, input = "{ type: object }") => ({
  [`tasks/support/${description}/task.yaml`]: `description: ${description}\ndriver: typescript\ninput: ${input}\noutput: { type: object }\n`,
  [`tasks/support/${description}/task.ts`]: "export default (input: object) => input;\n",
});

const tasks = {
  ...typescript("route", "{ type: object, properties: { ticket: { type: string } }, required: [ticket] }"),
  ...typescript("close"),
  "tasks/support/classify/task.yaml": inference("fake/any"),
  "tasks/support/classify/task.md": "Classify the ticket.\n",
};

/** An MCP tool that counts its calls in `calls`. */
function counted(calls: string[], definition: McpTool["definition"]): McpTool {
  return {
    definition,
    call: () => {
      calls.push(definition.name);
      return text(definition.name);
    },
  };
}

const mcp = (name: string, url: string) =>
  `${name}:\n  driver: mcp\n  url: ${url}\n  auth: { header: Authorization, secret: token }\n`;
const env = { token: secret };

interface Listed {
  tools: { name: string }[];
  unreachable: string[];
  commit?: string;
}

const listed = async (port: number) => {
  const got = await call(port, "GET", "/contracts");
  expect(got.status).toBe(200);
  return { ...got, list: got.json as Listed };
};

const entry = (tool: HostTool, kind: string) => ({
  name: tool.contract.name,
  kind,
  driver: tool.driver ?? "host",
  description: tool.contract.description,
  input: tool.contract.input,
  output: tool.contract.output,
  ...(tool.schemaTier === "foreign" && { schemaTier: "foreign" }),
  ...(tool.readOnly === true && { readOnly: true }),
});

const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

test("the listing holds exactly the tasks the loader loads, the server's tools and each connection's tools", async () => {
  const calls: string[] = [];
  const policy = await serveMcp([
    counted(calls, {
      name: "lookup",
      description: "Look up a policy",
      inputSchema: { type: "object", properties: { topic: { type: "string" } } },
      outputSchema: { type: "object", properties: { text: { type: "string" } } },
    }),
    counted(calls, { name: "audit", inputSchema: { type: "object" } }),
  ]);
  const http = await serve();
  const connections = `${mcp("policy", policy.url)}tickets-api: { driver: http, baseUrl: "${http.origin}" }\n`;
  const { port, workspace } = await apiServer(
    { ...tasks, [settingsFile]: connectionSettings(connections) },
    undefined,
    env,
  );

  const { tasks: loaded } = await filesystemCatalog(taskFormats, workspace).snapshot();
  const expectedTasks = Array.from(loaded, ([name, { manifest }]) => ({
    name,
    kind: "task",
    driver: manifest.driver,
    description: manifest.description,
    input: manifest.input,
    output: manifest.output,
  }));
  const sources = connectionsOf(parseYaml(connections), secretsOf(env), connectionDrivers);
  onTestFinished(sources.close);
  const published = await Promise.all(sources.sources.map(source => source.list(AbortSignal.timeout(10_000))));
  const own = [...leaseTools(inMemoryLeaseStore()), ...keyValueTools(inMemoryKeyValueStore())];
  const expected = [
    ...expectedTasks,
    ...own.map(tool => entry(tool, "host")),
    ...published.flat().map(tool => entry(tool, "connection")),
  ].sort(byName);

  const { list } = await listed(port);
  expect(list).toEqual({ tools: expected, unreachable: [], unusable: [] });
  expect(list.tools.map(tool => tool.name)).toEqual([
    "kv/delete",
    "kv/get",
    "kv/list",
    "kv/set",
    "lease/claim",
    "lease/release",
    "policy/audit",
    "policy/lookup",
    "support/classify",
    "support/close",
    "support/route",
    "tickets-api/request",
  ]);
  // The engine holds the MCP schemas with their dialect named, not as the server sent them.
  expect(list.tools.find(tool => tool.name === "policy/audit")).toMatchObject({
    driver: "mcp",
    schemaTier: "foreign",
    input: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object" },
  });
  expect(list.tools.find(tool => tool.name === "tickets-api/request")).not.toHaveProperty("schemaTier");
});

test("a request calls no tool, task or model and records no run, even while a run is in flight", async () => {
  const calls: string[] = [];
  const policy = await serveMcp([counted(calls, { name: "lookup", inputSchema: { type: "object" } })]);
  const http = await serve();
  const files = {
    ...tasks,
    "tasks/hold/task.yaml": inference("fake/hold"),
    "tasks/hold/task.md": "Wait.\n",
    [settingsFile]: connectionSettings(
      `${mcp("policy", policy.url)}tickets-api: { driver: http, baseUrl: "${http.origin}" }\n`,
    ),
  };
  const { server, port, fake } = await apiServer(files, undefined, env);
  const held = await server.engine.start("hold", {});
  await fake.holding(1);
  const { list } = await listed(port);
  expect(list.tools.map(tool => tool.name)).toContain("policy/lookup");
  expect(policy.received.length).toBeGreaterThan(0);
  expect({ calls, http: http.received, runs: (await runs(server)).length, opened: fake.captured.length }).toEqual({
    calls: [],
    http: [],
    runs: 1,
    opened: 1,
  });
  fake.release();
  await held.result;
});

const planted = "planted-list-failure-5c1e";

test("a connection that fails is unreachable, the others list, and its error reaches neither the answer nor the log", async () => {
  // A server whose list fails with an error that carries the planted text.
  const failing = await serveMcp([
    {
      get definition(): McpTool["definition"] {
        throw new Error(planted);
      },
      call: () => text("unused"),
    },
  ]);
  const down = await serveMcp([]);
  await down.stop();
  const wiki = await serveMcp([
    { definition: { name: "search", inputSchema: { type: "object" } }, call: () => text("") },
  ]);
  // The fixture can leak: the failing server's error does reach its client.
  await expect(connectMcp(failing.url).list(AbortSignal.timeout(10_000))).rejects.toThrow(planted);
  const connections = mcp("policy", failing.url) + mcp("down", down.url) + mcp("wiki", wiki.url);
  const files = { ...echo, [settingsFile]: connectionSettings(connections) };
  const { port, entries } = await apiServer(files, undefined, env);
  const { text: answer, list } = await listed(port);
  const logged = JSON.stringify(entries);
  for (const leak of [planted, "s3cr3t", failing.url, down.url]) {
    expect(answer).not.toContain(leak);
    expect(logged).not.toContain(leak);
  }
  expect(list.unreachable).toEqual(["down", "policy"]);
  expect(list.tools.map(tool => tool.name)).toEqual([
    "echo",
    "kv/delete",
    "kv/get",
    "kv/list",
    "kv/set",
    "lease/claim",
    "lease/release",
    "wiki/search",
  ]);
});

test("a task added to the working tree is listed by the next request without a restart", async () => {
  const { port, workspace } = await apiServer();
  const before = (await listed(port)).list.tools.map(tool => tool.name);
  expect(before).not.toContain("support/close");
  await put(workspace, typescript("close"));
  const after = (await listed(port)).list.tools.map(tool => tool.name);
  expect(after.filter(name => !before.includes(name))).toEqual(["support/close"]);
  expect((await listed(port)).list).not.toHaveProperty("commit");
});

test("a workspace whose tasks do not load is answered as a run's start is answered for it", async () => {
  const { port, workspace } = await apiServer();
  await mkdir(join(workspace, "tasks/broken"));
  await writeFile(join(workspace, "tasks/broken/task.yaml"), "description: [unclosed\n");
  const started = await call(port, "POST", "/runs", JSON.stringify({ task: "echo" }));
  const got = await call(port, "GET", "/contracts");
  expect(started.json).toMatchObject({ code: "invalid" });
  expect({ status: got.status, json: got.json }).toEqual({ status: started.status, json: { code: "invalid" } });
});

/** A task at `tasks/<name>` that returns its input. */
const plain = (name: string) => ({
  [`tasks/${name}/task.yaml`]:
    "description: Plain\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n",
  [`tasks/${name}/task.ts`]: "export default (input: object) => input;\n",
});

test("a workspace the server accepts lists every name once, and one it refuses is answered as a run is", async () => {
  const http = await serve();
  const files = {
    ...plain("kv"),
    ...plain("lease"),
    ...plain("tickets-api"),
    ...plain("kvstore/get"),
    [settingsFile]: connectionSettings(`tickets-api: { driver: http, baseUrl: "${http.origin}" }\n`),
  };
  const { port, workspace } = await apiServer(files);
  const names = (await listed(port)).list.tools.map(tool => tool.name);
  expect(names).toEqual(
    expect.arrayContaining(["kv", "kv/get", "lease", "lease/claim", "tickets-api", "tickets-api/request"]),
  );
  expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);

  await put(workspace, plain("tickets-api/request"));
  const started = await call(port, "POST", "/runs", JSON.stringify({ task: "kv" }));
  const got = await call(port, "GET", "/contracts");
  expect(started.json).toMatchObject({ code: "invalid" });
  expect({ status: got.status, json: got.json }).toEqual({ status: started.status, json: { code: "invalid" } });
});

test("with a ref the listing names the deployed commit and lists its tasks, and after a pull the new commit's", async () => {
  const { root, head } = await repository({ ...echoing("commit"), ...typescript("route") });
  await put(root, typescript("close"));
  const { port } = await serveAt(root, "main");
  const first = (await listed(port)).list;
  expect(first.commit).toBe(head);
  const names = first.tools.map(tool => tool.name);
  expect(names).toContain("support/route");
  expect(names).not.toContain("support/close");

  await put(root, typescript("open"));
  const next = commit(root);
  expect((await call(port, "POST", "/pull", "")).json).toMatchObject({ commit: next, changed: true });
  const second = (await listed(port)).list;
  expect(second.commit).toBe(next);
  expect(second.tools.map(tool => tool.name).filter(name => !names.includes(name))).toEqual([
    "support/close",
    "support/open",
  ]);
});
