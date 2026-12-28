import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";

import { apiServer, call } from "../support/api-workspace.js";
import { manifest, pullServer } from "../support/pull-workspace.js";
import { connectionSettings, echo, put, serve, serverWorkspace, settingsFile } from "../support/server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const task = (name: string) => ({
  [`tasks/${name}/task.yaml`]: manifest(),
  [`tasks/${name}/task.ts`]: "export default (input: object) => input;\n",
});

const connection = {
  [settingsFile]: connectionSettings("tickets-api:\n  driver: http\n  baseUrl: http://127.0.0.1:9\n"),
};

test.each([
  ["lease/claim", "The task name lease/claim is inside the namespace of the server's own tools"],
  ["kv/get/deep", "The task name kv/get/deep is inside the namespace of the server's own tools"],
])("starts with a task named %s with no tasks, and says why", async (name, message) => {
  const { server, port } = await apiServer({ ...echo, ...task(name), ...connection });
  expect(server.tasks).toBe(0);
  const { problems } = (await call(port, "GET", "/settings")).json as { problems: unknown[] };
  expect(problems).toEqual([{ path: "/workspace", code: "workspace_invalid", message }]);
});

test("a task named like a namespace, without a slash, or in a namespace no source owns starts", async () => {
  const files = { ...task("kv"), ...task("lease"), ...task("tickets-api"), ...task("kvstore/get") };
  const opening = serve(await serverWorkspace({ ...files, ...connection }));
  await expect(opening).resolves.toMatchObject({ server: { tasks: 4 } });
  const { server } = await opening;
  await expect(server.engine.invoke("kvstore/get", { a: 1 })).resolves.toMatchObject({ output: { a: 1 } });
});

test("a task named inside a connection's namespace added while the server runs fails every run until removed", async () => {
  const workspace = await serverWorkspace({ ...echo, ...connection });
  const { server } = await serve(workspace);
  await put(workspace, task("tickets-api/request"));
  await expect(server.engine.invoke("echo", {})).rejects.toMatchObject({ code: codes.invalid });
  await rm(join(workspace, "tasks/tickets-api"), { recursive: true });
  await expect(server.engine.invoke("echo", { a: 1 })).resolves.toMatchObject({ output: { a: 1 } });
});

test("a candidate with a task named inside a connection's namespace is refused as rejected", async () => {
  const p = await pullServer();
  const to = await p.advance(task("api/request"));
  const answer = await p.pull();
  expect([answer.status, answer.json]).toEqual([422, { code: "rejected" }]);
  expect(p.seen("pull refused")).toEqual([
    {
      level: "error",
      msg: "pull refused",
      code: "rejected",
      from: p.head,
      to,
      reason: "The task name api/request is inside the namespace of a connection",
    },
  ]);
  await p.unchanged();
});
