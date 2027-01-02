import { expect, test, vi } from "vitest";

import * as api from "../src/index.js";
import * as unserved from "../src/unserved.js";

const answer = { answered: true };

const answering = () => vi.fn<api.Sender>().mockResolvedValue(answer);

test("every operation of the document is an exported function", () => {
  const ids = Object.values(api.apiDocument.paths).flatMap(item =>
    Object.values(item).map(({ operationId }) => operationId),
  );
  expect(ids.length).toBeGreaterThan(0);
  const functions = Object.entries(api).flatMap(([name, value]) => (typeof value === "function" ? [name] : []));
  expect(functions.filter(name => !(name in unserved)).sort()).toEqual(ids.sort());
});

test("an operation with a path parameter hands over its URL and method, and resolves with the answer", async () => {
  const via = answering();
  expect(await api.readSavedRun("r1", { via })).toBe(answer);
  expect(via.mock.calls).toEqual([["/v2/runs/r1", { method: "GET" }]]);
});

test("an operation with query parameters puts those given in the URL, encoded", async () => {
  const via = answering();
  expect(await api.listSavedRuns({ taskId: "a/b", limit: 2 }, { via })).toBe(answer);
  expect(via.mock.calls).toEqual([["/v2/runs?taskId=a%2Fb&limit=2", { method: "GET" }]]);
});

test("an operation with a body hands it over as JSON, with its content type", async () => {
  const via = answering();
  const body = { requestId: "q1" };
  expect(await api.lookupReceipt(body, { via })).toBe(answer);
  const headers = { "Content-Type": "application/json" };
  expect(via.mock.calls).toEqual([["/v2/receipts/lookup", { method: "POST", headers, body: JSON.stringify(body) }]]);
});

test("an operation called without `via` rejects, saying so", async () => {
  await expect(api.readSavedRun("r1")).rejects.toThrow("`via`");
});
