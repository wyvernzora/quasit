import { once } from "node:events";
import { connect, createServer } from "node:net";

import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import {
  inMemoryRunStore,
  inMemoryTriggerStore,
  type RunStore,
  type RunSummary,
  type TriggerStore,
} from "@quasit/core";
import { openServer } from "@quasit/server";

import { serveCommand } from "../../src/serve/command.js";
import { serveMcp, text } from "../../../driver-mcp/test/mcp-server.js";
import { connections } from "../support/connection-spy.js";
import { notices, notifying, recorded } from "../support/failure-workspace.js";
import { connectionSettings, fakeInference, serverWorkspace, settingsFile } from "../support/server-workspace.js";
import { fakeTask, gate, triggerFiles, triggerServer } from "../support/trigger-workspace.js";

const history = vi.hoisted(() => ({
  /** Replaces the store's `interruptUnfinished`, and receives the real one. */
  interrupt: undefined as
    ((actual: () => Promise<readonly RunSummary[]>) => Promise<readonly RunSummary[]>) | undefined,
  /** The one run store of the test, which every server it opens keeps history in, as a database would be shared. */
  shared: undefined as RunStore | undefined,
}));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryRunStore() {
      const store = (history.shared ??= actual.inMemoryRunStore());
      return {
        ...store,
        interruptUnfinished() {
          const real = () => store.interruptUnfinished();
          return history.interrupt ? history.interrupt(real) : real();
        },
      };
    },
  };
});

vi.mock("@quasit/connections", async original =>
  (await import("../support/connection-spy.js")).spied(await original<typeof import("@quasit/connections")>()),
);

beforeEach(() => {
  history.interrupt = undefined;
  history.shared = undefined;
  connections.built = 0;
});

const minute = 60000;
const flow = "[{ source: claim, every: 60 }]";

/** A workspace with these files, and a history that holds a run of `task` that never ended, as after a crash. */
async function crashed(files: Record<string, string>, task: string) {
  const workspace = await serverWorkspace(files);
  await inMemoryRunStore().create({ runId: "left-1", task, startedAt: 1 });
  return workspace;
}

/** Whether the run left by `crashed` has been marked as interrupted. */
const marked = async () => (await inMemoryRunStore().read("left-1"))?.status === "interrupted";

test("start-up marks an unfinished run as interrupted and reports it once, and a later start reports nothing", async () => {
  const workspace = await crashed(notifying({}), "flow");
  const first = await triggerServer({}, { workspace });
  await first.until(() => first.count("notification sent") === 1);
  expect((await first.server.engine.runs.read("left-1"))?.status).toBe("interrupted");
  expect(await marked()).toBe(true);
  const [notice] = await recorded(first.server, "ops/notify");
  expect(notice?.input).toStrictEqual({ event: "run interrupted", task: "flow", runId: "left-1" });
  expect(first.entries).toEqual([
    {
      level: "info",
      msg: "notification sent",
      event: "run interrupted",
      runId: "left-1",
      notificationRunId: notice?.runId,
    },
  ]);
  await first.server.close({ graceMs: minute });
  const second = await triggerServer({}, { workspace });
  await second.server.close({ graceMs: minute });
  expect(second.entries).toEqual([]);
  expect(await notices(second.server)).toHaveLength(1);
});

test("a failure task that binds a connection's tool delivers the start-up notice through it", async () => {
  let looked = 0;
  const mcp = await serveMcp([
    {
      definition: { name: "lookup", inputSchema: { type: "object" } },
      call: () => {
        looked++;
        return text("found");
      },
    },
  ]);
  const files = notifying({ [settingsFile]: connectionSettings(`policy: { driver: mcp, url: "${mcp.url}" }`) });
  files["tasks/ops/notify/task.yaml"] = fakeTask("notify", {
    extra: "tools:\n  - alias: lookup\n    target: policy/lookup\n",
  });
  const workspace = await crashed(files, "flow");
  const t = await triggerServer(
    {},
    {
      workspace,
      handlers: { notify: (_input, _signal, invocation) => invocation.call("lookup", {}) },
    },
  );
  await t.until(() => t.count("notification sent") + t.count("notification failed") === 1);
  await t.server.close({ graceMs: minute });
  expect(t.entries.map(({ msg, error }) => [msg, error])).toEqual([["notification sent", undefined]]);
  expect(looked).toBe(1);
});

test("an unfinished test run is marked and not reported, beside a normal one that is", async () => {
  const workspace = await crashed(notifying({}), "flow");
  await inMemoryRunStore().create({ runId: "left-test", task: "flow", startedAt: 2, test: true });
  const t = await triggerServer({}, { workspace });
  await t.until(() => t.count("notification sent") === 1);
  await t.server.close({ graceMs: minute });
  expect((await inMemoryRunStore().read("left-test"))?.status).toBe("interrupted");
  expect(await marked()).toBe(true);
  const reported = (await recorded(t.server, "ops/notify")).map(notice => notice.input);
  expect(reported).toStrictEqual([{ event: "run interrupted", task: "flow", runId: "left-1" }]);
});

test("an unfinished run of the failure task itself is marked and not reported", async () => {
  const workspace = await crashed(notifying({}), "ops/notify");
  const t = await triggerServer({}, { workspace });
  await t.server.close({ graceMs: minute });
  expect(await marked()).toBe(true);
  expect(await recorded(t.server, "ops/notify")).toEqual([
    { runId: "left-1", status: "interrupted", input: undefined },
  ]);
  expect(t.entries).toEqual([]);
  expect(t.calls("notify")).toBe(0);
});

test("without onFailure an unfinished run is still marked and nothing starts", async () => {
  const files = { "tasks/ops/notify/task.yaml": fakeTask("notify"), "tasks/ops/notify/task.md": "Notify.\n" };
  const workspace = await crashed(files, "flow");
  const t = await triggerServer({}, { workspace });
  await t.server.close({ graceMs: minute });
  expect(await marked()).toBe(true);
  const runs: string[] = [];
  for await (const summary of t.server.engine.runs.list()) {
    runs.push(summary.runId);
  }
  expect(runs).toEqual(["left-1"]);
  expect(t.entries).toEqual([]);
  expect(t.calls("notify")).toBe(0);
});

test("a store that cannot mark the unfinished runs fails start-up by its stage and leaves nothing open", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const failure = Object.assign(new Error("EACCES: permission denied, open '/private'"), { code: "EACCES" });
  history.interrupt = () => Promise.reject(failure);
  const workspace = await crashed({ ...notifying(triggerFiles({ flow })) }, "flow");
  const fake = fakeInference();
  const lines: string[] = [];
  const code = await serveCommand(["serve", "--workspace", workspace, "--memory"], {
    env: {},
    signals: { on: () => undefined, off: () => undefined },
    inference: () => Promise.resolve(fake.driver),
    output: { log: (line: string) => lines.push(line), error: () => undefined },
  });
  expect(code).toBe(1);
  expect(lines.map(line => JSON.parse(line) as unknown)).toEqual([
    { level: "error", msg: "start-up failed", workspace, error: "Unfinished runs could not be marked (EACCES)" },
  ]);
  expect(connections.built).toBe(0);
  expect(fake.closed).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
  expect(await marked()).toBe(false);
});

test("a store that cannot mark the unfinished runs frees the health port it had bound", async () => {
  const probe = createServer();
  probe.listen(0);
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  probe.close();
  await once(probe, "close");
  history.interrupt = () => Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" }));
  const workspace = await crashed(notifying({}), "flow");
  const fake = fakeInference();
  const opening = openServer({
    workspace,
    memory: true,
    env: {},
    healthPort: port,
    inference: () => Promise.resolve(fake.driver),
  });
  await expect(opening).rejects.toMatchObject({ code: "EACCES" });
  const socket = connect(port, "127.0.0.1");
  const [failure] = (await once(socket, "error")) as [NodeJS.ErrnoException];
  expect(failure.code).toBe("ECONNREFUSED");
});

test("no trigger polls before the unfinished runs are marked", async () => {
  const order: string[] = [];
  const marking = Promise.withResolvers<undefined>();
  history.interrupt = async actual => {
    await marking.promise;
    const runs = await actual();
    order.push("marked");
    return runs;
  };
  const states = inMemoryTriggerStore();
  const store: TriggerStore = {
    get(id) {
      order.push("polled");
      return states.get(id);
    },
    set: (id, state) => states.set(id, state),
  };
  const workspace = await crashed(notifying(triggerFiles({ flow })), "flow");
  const opening = triggerServer({}, { workspace, store, handlers: { claim: () => ({ items: [] }) } });
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(order).toEqual([]);
  marking.resolve(undefined);
  const t = await opening;
  await t.until(() => t.sets.length === 1 && t.count("notification sent") === 1);
  expect(order).toEqual(["marked", "polled"]);
});

test("several unfinished runs are reported once each, apart from the failure task's own", async () => {
  const workspace = await crashed(notifying({}), "flow");
  const store = inMemoryRunStore();
  await store.create({ runId: "left-2", task: "other", startedAt: 2 });
  await store.create({ runId: "left-3", task: "ops/notify", startedAt: 3 });
  const t = await triggerServer({}, { workspace });
  await t.until(() => t.count("notification sent") === 2);
  await t.server.close({ graceMs: minute });
  const sent = (await notices(t.server)).filter(input => input !== undefined) as { runId: string }[];
  expect(sent.sort((a, b) => a.runId.localeCompare(b.runId))).toStrictEqual([
    { event: "run interrupted", task: "flow", runId: "left-1" },
    { event: "run interrupted", task: "other", runId: "left-2" },
  ]);
  expect(t.count("notification sent")).toBe(2);
});

test("start-up does not wait for the notifications it started", async () => {
  const notification = gate();
  const workspace = await crashed(notifying({}), "flow");
  const opening = triggerServer({}, { workspace, handlers: { notify: (_, signal) => notification.hold(signal) } });
  const late = new Promise<string>(resolve => setTimeout(resolve, 1000, "still opening after a second"));
  const t = await Promise.race([opening, late]);
  if (typeof t === "string") {
    throw new Error(t);
  }
  await t.until(() => t.calls("notify") === 1);
  expect(t.count("notification sent")).toBe(0);
  notification.release();
  await t.until(() => t.count("notification sent") === 1);
});

test("a health port in use fails start-up before the unfinished runs are marked", async () => {
  const taken = createServer();
  onTestFinished(() => {
    taken.close();
  });
  taken.listen(0);
  await once(taken, "listening");
  const { port } = taken.address() as { port: number };
  const workspace = await crashed(notifying({}), "flow");
  const fake = fakeInference();
  const opening = openServer({
    workspace,
    memory: true,
    env: {},
    healthPort: port,
    inference: () => Promise.resolve(fake.driver),
  });
  await expect(opening).rejects.toMatchObject({ code: "EADDRINUSE" });
  expect(await marked()).toBe(false);
  expect(fake.closed).toBe(1);
});

test("a start-up that fails before the marking leaves the unfinished runs unmarked", async () => {
  const workspace = await crashed(notifying({}), "flow");
  const failure = new Error("No inference");
  await expect(openServer({ workspace, memory: true, env: {}, inference: () => Promise.reject(failure) })).rejects.toBe(
    failure,
  );
  expect(await marked()).toBe(false);
  // The next call to mark them still finds the run unfinished.
  const left = await inMemoryRunStore().interruptUnfinished();
  expect(left.map(run => run.runId)).toEqual(["left-1"]);
});
