import { afterEach, expect, test, vi } from "vitest";

import { loadSource } from "../../../src/task/test-panel/use-source.js";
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

test("an answer that is not a run is a read that failed, not a source", async () => {
  for (const body of [{}, { run: {} }, { run: { status: "succeeded" }, events: {} }, [], null]) {
    answering(body);
    await expect(loadSource("r1"), JSON.stringify(body)).rejects.toThrow("The answer is not a run.");
  }
});
