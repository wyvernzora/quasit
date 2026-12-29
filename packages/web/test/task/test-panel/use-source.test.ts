import { afterEach, expect, test, vi } from "vitest";

import { newTest } from "../../../src/task/test-panel/recorded.js";
import { loadSource, sourceToTake } from "../../../src/task/test-panel/use-source.js";
import { rowsOf } from "../../support/task-code.js";
import { runOf } from "../../support/test-runs.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const answering = (body: unknown) => {
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(body)));
};

test("a source run is read into its input and the entries its pins send", async () => {
  answering(
    runOf([
      { id: "root", name: "t", at: 0, input: { a: 1 }, output: {} },
      { id: "k", parent: "root", name: "kv/get", task: false, at: 1, input: {}, output: { found: true } },
    ]),
  );
  const source = await loadSource("r1");
  expect(source.input).toEqual({ a: 1 });
  expect([...source.recorded]).toEqual([["kv/get", [{ output: { found: true } }]]]);
});

test("a run that recorded no input, as one that failed before its first call, is a read that failed", async () => {
  answering({ run: { status: "failed" }, events: [] });
  await expect(loadSource("r1")).rejects.toThrow("The run recorded no input.");
});

test("an answer that is not JSON is a read that failed, not a source", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response("", { status: 200 })));
  await expect(loadSource("r1")).rejects.toThrow(TypeError);
});

test("a source is taken once: a run as it is read, a case once the calls are known, a new test at once", () => {
  const waiting = { pending: true, focus: true };
  const read = { input: { a: 1 }, recorded: new Map() };
  const run = { ...waiting, runId: "r1", choice: "run" } as const;
  expect(sourceToTake(run, undefined, [])).toBeUndefined();
  expect(sourceToTake(run, read, undefined)).toBe(read);
  expect(sourceToTake({ ...run, pending: false }, read, [])).toBeUndefined();
  const opened = { file: "a.json", saved: { input: { b: 1 }, live: ["kv/*"], answers: {} } };
  const saved = { ...waiting, opened, choice: "case" } as const;
  expect(sourceToTake(saved, undefined, undefined)).toBeUndefined();
  expect(sourceToTake(saved, undefined, rowsOf("helpdesk/triage"))?.modes?.get("kv/set")).toBe("live");
  expect(sourceToTake({ ...waiting, choice: "typed" }, undefined, undefined)).toBe(newTest);
  expect(sourceToTake(undefined, undefined, [])).toBeUndefined();
});
