import { expect, test, vi } from "vitest";

import * as api from "../src/index.js";

const answer = { answered: true };

const answering = () => vi.fn<api.Sender>().mockResolvedValue(answer);

test("every operation of the document is an exported function", () => {
  const ids = Object.values(api.apiDocument.paths).flatMap(item =>
    Object.values(item).map(({ operationId }) => operationId),
  );
  expect(ids.length).toBeGreaterThan(0);
  const functions = Object.entries(api).filter(([, value]) => typeof value === "function");
  expect(functions.map(([name]) => name).sort()).toEqual(ids.sort());
});

test("an operation with a path parameter hands over its URL and method, and resolves with the answer", async () => {
  const via = answering();
  expect(await api.readRun("r1", { via })).toBe(answer);
  expect(via.mock.calls).toEqual([["/runs/r1", { method: "GET" }]]);
});

test("an operation with query parameters puts those given in the URL, encoded", async () => {
  const via = answering();
  expect(await api.listRuns({ task: "a/b", limit: 2 }, { via })).toBe(answer);
  expect(via.mock.calls).toEqual([["/runs?task=a%2Fb&limit=2", { method: "GET" }]]);
});

test("an operation with a body hands it over as JSON, with its content type", async () => {
  const via = answering();
  const body = { version: 4, settings: { workflows: [] } };
  expect(await api.writeSettings(body, { via })).toBe(answer);
  const headers = { "Content-Type": "application/json" };
  expect(via.mock.calls).toEqual([["/settings", { method: "PUT", headers, body: JSON.stringify(body) }]]);
});

test("an operation rejects with what `via` rejects with", async () => {
  const failure = new Error("Refused");
  await expect(api.readRun("r1", { via: () => Promise.reject(failure) })).rejects.toBe(failure);
});

test("an operation called without `via` rejects, saying so", async () => {
  await expect(api.readRun("r1")).rejects.toThrow("`via`");
});
