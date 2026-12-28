import { expect, test, vi } from "vitest";

import { codes, type JsonObject } from "@quasit/core";
import { openServer } from "@quasit/server";

import { apiServer, call } from "../../support/api-workspace.js";
import {
  fakeInference,
  inference,
  serve,
  serverWorkspace,
  settingsOption,
  withServer,
} from "../../support/server-workspace.js";

// Start-up can be slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const files = {
  "tasks/big/task.yaml": inference("fake/now"),
  "tasks/big/task.md": "Answer.\n",
  "tasks/hold/task.yaml": inference("fake/hold"),
  "tasks/hold/task.md": "Wait.\n",
};
/** Over the default byte budget of 64 MiB. */
const big = { text: "x".repeat(67200000) };
/** The inference driver's per-prompt ceilings at the largest it accepts, which the engine's run budget always binds. */
const raised = { limits: { timeoutMs: 2147483647, maxTurns: 2147483647, maxToolCalls: 2147483647 } };

/** Replace the server settings through `PUT /settings`, over the version stored now, and answer the stored document. */
async function store(port: number, server: JsonObject) {
  const { version, settings } = (await call(port, "GET", "/settings")).json as {
    version: number;
    settings: JsonObject;
  };
  const put = await call(port, "PUT", "/settings", JSON.stringify({ version, settings: { ...settings, server } }));
  expect(put.status).toBe(200);
  return put.json;
}

test("a server with no settings document runs with the defaults", async () => {
  const workspace = await serverWorkspace(files);
  const { server, fake } = await serve(workspace);
  await expect(server.engine.invoke("big", big)).rejects.toMatchObject({ code: codes.limit });
  await expect(server.engine.invoke("big", {})).resolves.toMatchObject({ output: {} });
  expect(fake.captured).toEqual([false]);
});

test("limits from the settings raise the ceilings and a manifest is still held to its own", async () => {
  const workspace = await serverWorkspace(
    withServer(
      {
        ...files,
        "tasks/small/task.yaml": inference("fake/now", "limits: { maxBytes: 1000 }\n"),
        "tasks/small/task.md": "Answer.\n",
      },
      { limits: { maxBytes: 70000000 } },
    ),
  );
  const { server } = await serve(workspace);
  await expect(server.engine.invoke("big", big)).resolves.toMatchObject({ output: {} });
  await expect(server.engine.invoke("small", big)).rejects.toMatchObject({ code: codes.limit });
  await expect(server.engine.invoke("small", { text: "x".repeat(2000) })).rejects.toMatchObject({ code: codes.limit });
  await expect(server.engine.invoke("small", {})).resolves.toMatchObject({ output: {} });
});

test("a limit other than maxBytes from the settings reaches the engine", async () => {
  const workspace = await serverWorkspace(withServer(files, { limits: { timeoutMs: 50 } }));
  const { server } = await serve(workspace);
  const held = new Promise(resolve => setTimeout(resolve, 1000, "still held after a second"));
  await expect(Promise.race([server.engine.invoke("hold", {}), held])).rejects.toMatchObject({ code: codes.timeout });
});

test("a limit changed through PUT /settings binds the next run and not a run in flight", async () => {
  const { server, port, fake } = await apiServer(files);
  const text = "x".repeat(2000);
  const first = await server.engine.start("hold", { text });
  await fake.holding(1);
  await store(port, { limits: { maxBytes: 1000 } });
  const limits = { maxBytes: 1000 };
  expect((await call(port, "GET", "/settings")).json).toMatchObject({ settings: { server: { limits } } });
  await expect(server.engine.invoke("big", { text })).rejects.toMatchObject({ code: codes.limit });
  await expect(server.engine.invoke("big", {})).resolves.toMatchObject({ output: {} });
  fake.release();
  await expect(first.result).resolves.toMatchObject({ output: {} });
});

test("conversation capture switched on through PUT /settings applies to the next run only", async () => {
  const { server, port, fake } = await apiServer(files);
  const first = await server.engine.start("hold", {});
  await fake.holding(1);
  await store(port, { captureConversation: true });
  await server.engine.invoke("big", {});
  fake.release();
  await first.result;
  expect(fake.captured).toEqual([false, true]);
});

test.each([
  ["nothing set", {}, raised],
  ["limits above the driver's defaults", { limits: { timeoutMs: 3600000, maxModelRequests: 20000 } }, raised],
  ["limits below the driver's defaults", { limits: { timeoutMs: 1000, maxToolCalls: 0 } }, raised],
  ["one session", { maxSessions: 1 }, { ...raised, maxSessions: 1 }],
  ["the largest session cap", { maxSessions: 2147483647 }, { ...raised, maxSessions: 2147483647 }],
])(
  "with %s the inference driver is opened with the largest ceilings and the session cap",
  async (_, given, options) => {
    const workspace = await serverWorkspace(withServer(files, given));
    const open = vi.fn(() => Promise.resolve(fakeInference().driver));
    const server = await openServer({
      workspace,
      memory: true,
      ...(await settingsOption(workspace)),
      env: {},
      inference: open,
    });
    await server.close({ graceMs: 0 });
    expect(open.mock.calls).toEqual([[options]]);
  },
);

test("each session cap the settings apply is given to the running driver, and unset gives none", async () => {
  const setMaxSessions = vi.fn();
  const fake = fakeInference();
  const { port } = await apiServer(withServer(files, { maxSessions: 2 }), { ...fake.driver, setMaxSessions });
  expect(setMaxSessions.mock.calls).toEqual([[2]]);
  await store(port, { maxSessions: 5 });
  await store(port, {});
  expect(setMaxSessions.mock.calls).toEqual([[2], [5], [undefined]]);
});

test("a publisher whose name and email the catalog accepts is stored as given", async () => {
  const { port } = await apiServer(files);
  const publisher = { name: "Ops Team", email: "ops@example.invalid" };
  expect(await store(port, { publisher })).toMatchObject({ settings: { server: { publisher } }, problems: [] });
  expect((await call(port, "GET", "/settings")).json).toMatchObject({ settings: { server: { publisher } } });
});
