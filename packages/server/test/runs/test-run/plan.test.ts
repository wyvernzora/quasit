import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";

import { apiServer, call } from "../../support/api-workspace.js";
import { notices, notifying } from "../../support/failure-workspace.js";

import { callsOf, finished, syncWorkspace } from "./workspace.js";

// Every run here starts a TypeScript worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const flow = { task: "support/flow", input: {} };

test("an unanswered write is refused and never sent, while a read the plan makes live is", async () => {
  const { files, catalog, crm } = await syncWorkspace();
  const { port } = await apiServer(files);
  const { run, events } = await finished(port, { ...flow, test: { live: ["catalog/request"] } });
  expect(run.status).toBe("failed");
  expect(catalog.received.map(({ method, url }) => [method, url])).toEqual([["GET", "/items/1"]]);
  expect(crm.received).toEqual([]);
  const modes = callsOf(events).map(({ start, end }) => [start.name, start.mode, end?.error]);
  expect(modes).toEqual([
    ["support/flow", undefined, codes.tool],
    ["support/sync", undefined, codes.tool],
    ["catalog/request", "live", undefined],
    ["crm/request", "refused", codes.tool],
  ]);
  const refused = callsOf(events).find(({ start }) => start.name === "crm/request");
  expect(refused?.end?.errorText).toBe("Refused in a test run. Name it in live or give it an answer: crm/request");
});

test("answers stand in for the read and the write, and history lists the run as a test with its modes", async () => {
  const { files, catalog, crm } = await syncWorkspace();
  const { port } = await apiServer(files);
  const answers = {
    "catalog/request": [{ input: { method: "GET", path: "/items/1" }, output: { status: 200, json: { id: 2 } } }],
    "crm/request": [{ output: { status: 201, json: { note: 9 } } }],
  };
  const tested = await finished(port, { ...flow, test: { answers } });
  expect(tested.run).toMatchObject({ status: "succeeded", test: true });
  expect(callsOf(tested.events).map(({ start }) => start.mode)).toEqual([undefined, undefined, "pinned", "mocked"]);
  expect(tested.events.at(-2)).toMatchObject({ output: { value: { item: { id: 2 }, note: { note: 9 } } } });
  expect([catalog.received, crm.received]).toEqual([[], []]);
  const normal = await finished(port, flow);
  expect(normal.run.status).toBe("succeeded");
  expect(Object.keys(normal.run)).not.toContain("test");
  expect(JSON.stringify(normal.events)).not.toMatch(/"mode"|"unlisted"/);
  const listed = (await call(port, "GET", "/runs")).json as { runs: Record<string, unknown>[] };
  const byId = new Map(listed.runs.map(summary => [summary.runId, summary]));
  expect(byId.get(tested.runId)).toMatchObject({ test: true });
  expect(Object.keys(byId.get(normal.runId) ?? {})).not.toContain("test");
});

test("a failed test run notifies nobody, and a failed normal run still does", async () => {
  const { files } = await syncWorkspace();
  const broken = {
    "tasks/support/broken/task.yaml":
      "description: Fail\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n",
    "tasks/support/broken/task.ts": 'export default () => { throw new Error("broken"); };\n',
  };
  const { server, port } = await apiServer(notifying({ ...files, ...broken }));
  const refused = await finished(port, { ...flow, test: {} });
  const thrown = await finished(port, { task: "support/broken", input: {}, test: {} });
  expect([refused.run.status, thrown.run.status]).toEqual(["failed", "failed"]);
  const normal = await finished(port, { task: "support/broken", input: {} });
  expect(normal.run.status).toBe("failed");
  // The test runs failed first, so a notice of theirs would already be recorded once the normal run's is.
  await vi.waitFor(
    async () => {
      expect(await notices(server)).not.toEqual([]);
    },
    { timeout: 20_000 },
  );
  expect(await notices(server)).toEqual([
    { event: "run failed", task: "support/broken", runId: normal.runId, code: codes.internal },
  ]);
});
