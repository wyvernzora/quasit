import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Case } from "@quasit/catalog/case";

import { type Replay, replay } from "../../src/cases/replay.js";
import { settle } from "../support/fake-drafts.js";
import { fakeRuns } from "../support/fake-runs.js";

let runs: ReturnType<typeof fakeRuns>;

beforeEach(() => {
  vi.useFakeTimers();
  runs = fakeRuns();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const empty: Case = { input: {}, live: [], answers: {} };
const replayed = (options: Partial<Replay> = {}) =>
  replay({ task: "a/b", saved: empty, files: new Map(), signal: new AbortController().signal, ...options });

test("a replay sends the case's input, pins and mocks, and neither what it names live nor what it expects", async () => {
  runs.output = () => ({});
  const answers = { "crm/get": [{ input: { id: 1 }, output: { a: 1 } }], "crm/put": [{ output: {} }] };
  await replayed({ saved: { name: "n", input: { id: 1 }, live: ["crm/*"], answers, expect: { a: 1 } } });
  await replayed();
  expect(runs.bodies).toEqual([
    { task: "a/b", input: { id: 1 }, test: { answers } },
    { task: "a/b", input: {}, test: {} },
  ]);
});

test("a replay runs over the draft's files, deletions included", async () => {
  runs.output = () => ({});
  const files = new Map([
    ["tasks/a/b/task.ts", "x"],
    ["tasks/a/c/task.ts", null],
  ]);
  await replayed({ files });
  expect(runs.bodies).toEqual([{ task: "a/b", input: {}, test: {}, overlay: Object.fromEntries(files) }]);
});

test("the run is read at once and then every two seconds until it has ended", async () => {
  const outcome = replayed();
  await settle();
  expect(runs.reads).toEqual(["/runs/0"]);
  await vi.advanceTimersByTimeAsync(1999);
  expect(runs.reads).toHaveLength(1);
  runs.end(0, { done: true });
  await vi.advanceTimersByTimeAsync(1);
  expect(await outcome).toMatchObject({ ended: { run: { runId: "0", status: "succeeded" } } });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(runs.reads).toHaveLength(2);
});

test("a refusal is a reason, with the server's code and message, and reads no run", async () => {
  const refusals = [
    [403, { code: "overlays_off" }, "The server refused this: overlays_off"],
    [413, { code: "limit" }, "The server refused this: limit"],
    [409, { code: "conflict" }, "The server refused this: conflict"],
    [400, { code: "invalid", message: "Unknown task" }, "The server refused this: invalid: Unknown task"],
  ] as const;
  for (const [status, body, reason] of refusals) {
    runs.refuse = () => Response.json(body, { status });
    expect(await replayed()).toEqual({ reason });
  }
  expect(runs.reads).toEqual([]);
});

test("a start the server did not answer says a run may have started", async () => {
  runs.refuse = () => new Response("", { status: 202 });
  expect(await replayed()).toEqual({
    reason: "The server did not answer, so a run of b may have started: look for it in Runs.",
  });
});

test("a run that cannot be read is a reason too", async () => {
  runs.lose = () => Response.json({ code: "not_found" }, { status: 404 });
  expect(await replayed()).toEqual({ reason: "not_found" });
});

test("an abort settles a replay at once and reads its run no more, and one aborted before starts none", async () => {
  const aborting = new AbortController();
  const { signal } = aborting;
  const settled = vi.fn();
  void replayed({ signal }).then(settled);
  await settle();
  expect(settled).not.toHaveBeenCalled();
  aborting.abort();
  await settle();
  expect(settled).toHaveBeenCalledWith(undefined);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(runs.reads).toHaveLength(1);
  expect(await replayed({ signal })).toBeUndefined();
  expect(runs.bodies).toHaveLength(1);
});
