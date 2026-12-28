import { expect, test } from "vitest";

import { fakeTimers, triggerFiles, triggerServer } from "../../support/trigger-workspace.js";

test("a trigger starts a normal run, never a test run", async () => {
  fakeTimers();
  let polled = false;
  const claim = () => {
    const items = polled ? [] : ["a"];
    polled = true;
    return { items };
  };
  const t = await triggerServer(triggerFiles({ flow: "[{ source: claim, every: 60 }]" }), { handlers: { claim } });
  await t.until(() => t.count("run finished") === 1);
  const runId = String(t.entries.find(entry => entry.msg === "run started")?.runId);
  const summaries = [];
  for await (const summary of t.server.engine.runs.list()) {
    summaries.push(summary);
  }
  expect(summaries.map(summary => summary.runId)).toEqual([runId]);
  expect(Object.keys(summaries[0] ?? {})).not.toContain("test");
  const trace = await t.server.engine.runs.read(runId);
  expect(trace?.status).toBe("succeeded");
  expect(JSON.stringify(trace)).not.toMatch(/"test"|"mode"/);
  expect(t.entries.every(entry => !("test" in entry))).toBe(true);
});
