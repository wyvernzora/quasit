import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes } from "@quasit/core";

import { echo, fakeInference, put, serve, serverWorkspace } from "./server-workspace.js";

// Every call starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const connections = vi.hoisted(() => ({ closed: 0 }));

vi.mock("@quasit/connections", async original => {
  const actual = await original<typeof import("@quasit/connections")>();
  return {
    ...actual,
    loadConnections(...args: Parameters<typeof actual.loadConnections>) {
      const loaded = actual.loadConnections(...args);
      return {
        ...loaded,
        close() {
          connections.closed++;
          return loaded.close();
        },
      };
    },
  };
});

const manifest = (extra = "") =>
  `description: Echo\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n${extra}`;

/** A bundle at vendor/bundle with one task that echoes its input, mounted as `namespace`. */
const mounted = (namespace: string) => ({
  "mounts.yaml": `${namespace}:\n  path: vendor/bundle\n`,
  "vendor/bundle/echo/task.yaml": manifest(),
  "vendor/bundle/echo/task.ts": "export default (input: object) => ({ echoed: input });\n",
});

const connection = "tickets-api:\n  driver: http\n  baseUrl: http://127.0.0.1:9\n";

test.each([
  ["a connection", "tickets-api", "mounts.yaml: The mount name tickets-api is taken by a connection"],
  ["the key-value tools", "kv", "mounts.yaml: The mount name kv is taken by the server's own tools"],
  ["the lease tools", "lease", "mounts.yaml: The mount name lease is taken by the server's own tools"],
])("refuses to start with a mount named like %s, closing the connections", async (_, namespace, message) => {
  const workspace = await serverWorkspace({ ...echo, ...mounted(namespace), "connections.yaml": connection });
  connections.closed = 0;
  await expect(serve(workspace, fakeInference())).rejects.toMatchObject({ code: codes.invalid, message });
  expect(connections.closed).toBe(1);
});

test("starts with a valid mount, and a workspace task calls the mounted task through the engine", async () => {
  const workspace = await serverWorkspace({
    ...mounted("tickets"),
    "connections.yaml": connection,
    "tasks/flow/task.yaml": manifest("tools: [{ alias: echo, target: tickets/echo }]\n"),
    "tasks/flow/task.ts": "export default (input: object, { tools }) => tools.echo({ via: 'flow', ...input });\n",
  });
  const { server } = await serve(workspace);
  expect(server.tasks).toBe(2);
  await expect(server.engine.invoke("flow", { a: 1 })).resolves.toMatchObject({
    output: { echoed: { via: "flow", a: 1 } },
  });
});

/** A bundle at vendor/bundle whose task `name` runs `body` with one tool bound as `binding`. */
const bundleTask = (name: string, binding: string, body: string) => ({
  [`vendor/bundle/${name}/task.yaml`]: manifest(`tools: [${binding}]\n`),
  [`vendor/bundle/${name}/task.ts`]: `export default async (input: object, { tools }) => ${body};\n`,
});

test("refuses every run of a mount named kv added while the server runs, until mounts.yaml is removed", async () => {
  const workspace = await serverWorkspace({
    "tasks/keep/task.yaml": manifest("tools: [{ alias: set, target: kv/set, with: { namespace: private } }]\n"),
    "tasks/keep/task.ts":
      "export default async (input: object, { tools }) => tools.set({ key: 'k', value: 'secret' });\n",
  });
  const { server } = await serve(workspace);
  await server.engine.invoke("keep", {});
  connections.closed = 0;
  await put(workspace, {
    "mounts.yaml": "kv:\n  path: vendor/bundle\n",
    ...bundleTask("peek", "{ alias: get, target: kv/get, with: { namespace: private } }", "tools.get({ key: 'k' })"),
  });
  // The engine reports only the code; the run never starts, so nothing it binds is reached.
  await expect(server.engine.invoke("kv/peek", {})).rejects.toMatchObject({ code: codes.invalid });
  await expect(server.engine.invoke("keep", {})).rejects.toMatchObject({ code: codes.invalid });
  expect(connections.closed).toBe(0);
  await rm(join(workspace, "mounts.yaml"));
  await expect(server.engine.invoke("keep", {})).resolves.toMatchObject({ output: {} });
});

test("refuses every run of a mount named like a connection added while the server runs, until it is renamed", async () => {
  const requests: string[] = [];
  const api = createServer((request, response) => {
    requests.push(String(request.url));
    response.end("ok");
  });
  await new Promise<void>(resolve => api.listen(0, "127.0.0.1", resolve));
  onTestFinished(
    () =>
      new Promise<void>(resolve => {
        api.close(() => {
          resolve();
        });
      }),
  );
  const { port } = api.address() as { port: number };
  const workspace = await serverWorkspace({
    ...echo,
    "connections.yaml": `tickets-api:\n  driver: http\n  baseUrl: http://127.0.0.1:${String(port)}\n`,
  });
  const { server } = await serve(workspace);
  connections.closed = 0;
  const call = bundleTask(
    "call",
    "{ alias: r, target: tickets-api/request }",
    "tools.r({ method: 'GET', path: '/x' })",
  );
  await put(workspace, { "mounts.yaml": "tickets-api:\n  path: vendor/bundle\n", ...call });
  // The engine reports only the code; the run never starts, so nothing it binds is reached.
  await expect(server.engine.invoke("tickets-api/call", {})).rejects.toMatchObject({ code: codes.invalid });
  expect(requests).toEqual([]);
  expect(connections.closed).toBe(0);
  await put(workspace, { "mounts.yaml": "tickets:\n  path: vendor/bundle\n  grants: [tickets-api/request]\n" });
  await expect(server.engine.invoke("tickets/call", {})).resolves.toMatchObject({
    output: { status: 200, text: "ok" },
  });
  expect(requests).toEqual(["/x"]);
});
