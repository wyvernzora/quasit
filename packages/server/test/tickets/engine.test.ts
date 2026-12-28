import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes, createRunInspector, type DriverEvent, inMemoryRunStore } from "@quasit/core";

import { ticketEngine } from "../support/ticket-engine.js";
import { ticketFixture, type Scenario } from "../support/ticket-fixture.js";
import { ticketWorkspace } from "../support/ticket-workspace.js";

const root = "support/route-ticket";

async function setup(id: Scenario, maxSessions = 2, fixture = ticketFixture(id)) {
  const workspace = await ticketWorkspace();
  const store = inMemoryRunStore();
  const engine = await ticketEngine(workspace, store, fixture.tools, { maxSessions });
  onTestFinished(() => engine.close({ cancel: true }));
  return { workspace, store, engine, fixture, inspector: createRunInspector(engine.runs) };
}

test.each([
  ["closed", { status: "closed" }, 1],
  ["stale", { status: "stale" }, 2],
  ["missing-reference", { status: "routed", queue: "review" }, 2],
] as const)(
  "routes %s with a version-checked effect",
  async (id, output, version) => {
    const { engine, fixture, inspector } = await setup(id);
    const events: DriverEvent[] = [];
    const result = await engine.invoke(root, { id }, { onEvent: event => events.push(event) });
    expect(result.output).toEqual(output);
    expect(fixture.current()).toMatchObject({ version, queue: result.output.queue });
    const tree = await inspector.tree(result.runId);
    expect(tree?.status).toBe("succeeded");
    const attempts = events.filter(event => event.type === "usage");
    if (id === "closed") {
      expect(attempts).toHaveLength(0);
      expect(tree?.calls[0]?.children).toMatchObject([{ kind: "invocation", name: "support/get-ticket" }]);
      expect(tree?.usage).toBeUndefined();
    } else {
      expect(attempts).toHaveLength(3);
      for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const) {
        expect(tree?.usage?.[key]).toBe(attempts.reduce((sum, event) => sum + (event.usage[key] ?? 0), 0));
      }
    }
  },
  30000,
);

test("a classifier requesting the write directly is denied before dispatch", async () => {
  const { workspace, engine, fixture } = await setup("open");
  const path = join(workspace, "tasks/support/classify-message/task.yaml");
  const manifest = await readFile(path, "utf8");
  await writeFile(path, manifest + "  - alias: write\n    target: fixture/conditional-route\n");
  await expect(engine.invoke(root, { id: "open" })).rejects.toMatchObject({ code: codes.tool });
  expect(fixture.current().version).toBe(1);
});

test("two runs reading the same version can commit only once", async () => {
  const fixture = ticketFixture("open");
  const read = fixture.tools.find(tool => tool.contract.name === "fixture/get-ticket");
  if (!read) {
    throw new Error("Missing ticket reader");
  }
  const snapshot = read.execute.bind(read);
  const both = Promise.withResolvers<undefined>();
  let count = 0;
  vi.spyOn(read, "execute").mockImplementation(async (input, signal) => {
    const ticket = await snapshot(input, signal);
    if (++count === 2) {
      both.resolve(undefined);
    }
    await both.promise;
    return ticket;
  });
  const { engine, inspector } = await setup("open", 2, fixture);
  const runs = await Promise.all([engine.invoke(root, { id: "open" }), engine.invoke(root, { id: "open" })]);
  expect(runs.map(run => run.output.status).sort()).toEqual(["routed", "stale"]);
  expect(fixture.current()).toMatchObject({ version: 2, queue: "orders" });
  expect(new Set(runs.map(run => run.runId)).size).toBe(2);
  for (const { runId } of runs) {
    expect((await inspector.tree(runId))?.status).toBe("succeeded");
  }
}, 30000);

test("a saturated classifier waits for the session and cancellation drains its nested policy call", async () => {
  const fixture = ticketFixture("open");
  const policy = fixture.tools.find(tool => tool.contract.name === "fixture/read-policy");
  if (!policy) {
    throw new Error("Missing policy reader");
  }
  const entered = Promise.withResolvers<AbortSignal>();
  vi.spyOn(policy, "execute").mockImplementationOnce((_, signal) => {
    entered.resolve(signal);
    return new Promise((_, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          reject(new Error("Cancelled"));
        },
        { once: true },
      );
    });
  });
  const { engine, store } = await setup("open", 1, fixture);
  const control = new AbortController();
  const pending = engine.invoke(root, { id: "open" }, { signal: control.signal });
  const cancelled = expect(pending).rejects.toMatchObject({ code: codes.cancelled });
  const active = await entered.promise;
  const waiting = new AbortController();
  try {
    const second = engine.invoke(root, { id: "open" }, { signal: waiting.signal });
    const late = Promise.race([second, new Promise(resolve => setTimeout(resolve, 100, "waiting"))]);
    await expect(late).resolves.toBe("waiting");
    waiting.abort();
    await expect(second).rejects.toMatchObject({ code: codes.cancelled });
  } finally {
    waiting.abort();
    control.abort();
  }
  await cancelled;
  await engine.close();
  expect(active.aborted).toBe(true);
  expect(fixture.current()).toMatchObject({ version: 1, queue: undefined });
  const statuses = [];
  for await (const run of store.list()) {
    statuses.push(run.status);
  }
  expect(statuses).toEqual(["cancelled", "cancelled"]);
}, 20000);
