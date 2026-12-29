import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { parseCase } from "@quasit/catalog/case";

import type { SavedCase } from "../../src/cases/list.js";
import { fakeDrafts, settle } from "../support/fake-drafts.js";
import { fakeRuns } from "../support/fake-runs.js";
import { runOf } from "../support/test-runs.js";

let server: ReturnType<typeof fakeDrafts>;
let runs: ReturnType<typeof fakeRuns>;

/** A page loaded afresh, which has read the draft and the commit. */
async function page() {
  vi.resetModules();
  const draft = await import("../../src/draft/store.js");
  const published = await import("../../src/version/published.js");
  const results = await import("../../src/cases/results.js");
  await draft.loadDraft();
  return { ...results, typed: draft.typed, loadDraft: draft.loadDraft, readPublished: published.readPublished };
}

beforeEach(() => {
  vi.useFakeTimers();
  server = fakeDrafts();
  runs = fakeRuns();
  runs.commit = server.commit;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const caseAt = (file: string, text = '{"expect":{"ok":true}}'): SavedCase => ({
  ...{ task: "a", path: "tasks/a/cases/" + file, file, name: file, text },
  parsed: parseCase(text),
});
const one = caseAt("one.json");
const signal = new AbortController().signal;
const code = "tasks/a/task.ts";

/** A page that ran the case `one`, which passed. */
async function passedPage() {
  runs.output = () => ({ ok: true });
  const shown = await page();
  await shown.runOne(one, signal);
  expect(shown.resultOf(one)).toEqual({ status: "passed" });
  return shown;
}

test("a case reads as not run, then running, then passed or failed with what it got, each change heard", async () => {
  const { resultOf, runOne, subscribe } = await page();
  const heard: string[] = [];
  const stop = subscribe(() => heard.push(resultOf(one).status));
  expect(resultOf(one)).toEqual({ status: "not run" });
  const count = runOne(one, signal);
  await settle();
  expect(resultOf(one)).toEqual({ status: "running" });
  runs.end(0, { ok: false });
  await vi.advanceTimersByTimeAsync(2000);
  expect(await count).toEqual({ passed: 0, ran: 1 });
  expect(resultOf(one)).toEqual({ status: "failed", got: { output: { ok: false } } });
  runs.output = () => ({ ok: true });
  expect(await runOne(one, signal)).toEqual({ passed: 1, ran: 1 });
  expect(resultOf(one)).toEqual({ status: "passed" });
  expect(heard).toEqual(["running", "failed", "running", "passed"]);
  stop();
  await runOne(one, signal);
  expect(heard).toHaveLength(4);
});

test("a refused replay fails its case with the reason", async () => {
  const { resultOf, runOne } = await page();
  runs.refuse = () => Response.json({ code: "limit" }, { status: 413 });
  expect(await runOne(one, signal)).toEqual({ passed: 0, ran: 1 });
  expect(resultOf(one)).toEqual({ status: "failed", got: { reason: "The server refused this: limit" } });
});

test("a result goes stale when another commit is deployed, which is heard", async () => {
  const { resultOf, readPublished, subscribe } = await passedPage();
  const heard = vi.fn();
  subscribe(heard);
  await readPublished();
  expect(resultOf(one)).toEqual({ status: "passed" });
  server.commit = "c1";
  await readPublished();
  expect(heard).toHaveBeenCalled();
  expect(resultOf(one)).toEqual({ status: "not run" });
});

test("a result is of the commit its run recorded, though the page showed an older one when it started", async () => {
  runs.output = () => ({ ok: true });
  const { resultOf, readPublished, runOne } = await page();
  runs.commit = "c1";
  await runOne(one, signal);
  expect(resultOf(one)).toEqual({ status: "not run" });
  server.commit = "c1";
  await readPublished();
  expect(resultOf(one)).toEqual({ status: "passed" });
});

test("a result goes stale when the draft changes a task, and is of the draft its run was sent", async () => {
  const { resultOf, runOne, subscribe, typed } = await passedPage();
  const heard = vi.fn();
  const stop = subscribe(heard);
  typed(code, "t1", "t0");
  stop();
  expect(heard).toHaveBeenCalled();
  expect(resultOf(one)).toEqual({ status: "not run" });
  await runOne(one, signal);
  expect(runs.bodies.at(-1)).toMatchObject({ overlay: { [code]: "t1" } });
  expect(resultOf(one)).toEqual({ status: "passed" });
  typed(code, "t2", "t0");
  expect(resultOf(one)).toEqual({ status: "not run" });
  // Back to the text it ran, and then stored by the server.
  typed(code, "t1", "t0");
  server.auto = true;
  await vi.advanceTimersByTimeAsync(1000);
  expect(server.held?.overlay).toEqual({ [code]: "t1" });
  expect(resultOf(one)).toEqual({ status: "passed" });
});

test("a result of a draft that changed while the case ran is not of the draft as it is", async () => {
  const { resultOf, runOne, typed } = await page();
  const count = runOne(one, signal);
  await settle();
  typed(code, "t1", "t0");
  runs.end(0, { ok: true });
  await vi.advanceTimersByTimeAsync(2000);
  await count;
  expect(resultOf(one)).toEqual({ status: "not run" });
});

test("a result goes stale when its own case's text changes, and not when another case's does", async () => {
  const { resultOf, typed } = await passedPage();
  typed("tasks/a/cases/two.json", "{}", undefined);
  typed("tasks/b/cases/one.json", "{}", "gone");
  expect(resultOf(one)).toEqual({ status: "passed" });
  expect(resultOf(caseAt("one.json", '{"expect":{"ok":false}}'))).toEqual({ status: "not run" });
});

test("a failed result of a run stays when another case's text changes", async () => {
  const { resultOf, runOne, typed } = await page();
  runs.output = () => ({ ok: false });
  await runOne(one, signal);
  typed("tasks/a/cases/two.json", "{}", undefined);
  expect(resultOf(one)).toEqual({ status: "failed", got: { output: { ok: false } } });
});

test("all cases run one at a time by path, but one that does not parse, and the count is of those that ran", async () => {
  const { resultOf, runAll } = await page();
  const cases = [
    caseAt("c.json", '{"input":{"n":3}}'),
    caseAt("bad.json", "{"),
    caseAt("b.json", '{"input":{"n":2},"expect":{"n":2}}'),
    caseAt("a.json", '{"input":{"n":1},"expect":{"n":0}}'),
  ];
  const inputs = () => runs.bodies.map(({ input }) => input);
  const statuses = () => cases.map(each => resultOf(each).status);
  const count = runAll(cases, signal);
  await settle();
  expect(inputs()).toEqual([{ n: 1 }]);
  expect(statuses()).toEqual(["not run", "not run", "not run", "running"]);
  runs.end(0, { n: 1 });
  runs.output = ({ input }) => ({ ...input });
  await vi.advanceTimersByTimeAsync(2000);
  expect(await count).toEqual({ passed: 2, ran: 3 });
  expect(inputs()).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
  expect(statuses()).toEqual(["passed", "not run", "passed", "failed"]);
});

test("while cases run another request runs none, and the next one after they ended does", async () => {
  const { runAll, runOne } = await page();
  const first = runAll([one], signal);
  await settle();
  const refused = [runAll([caseAt("two.json")], signal), runOne(caseAt("two.json"), signal)];
  await settle();
  expect(runs.bodies).toHaveLength(1);
  expect(await Promise.all(refused)).toEqual([undefined, undefined]);
  runs.end(0, { ok: true });
  await vi.advanceTimersByTimeAsync(2000);
  expect(await first).toEqual({ passed: 1, ran: 1 });
  runs.output = () => ({ ok: true });
  expect(await runAll([one], signal)).toEqual({ passed: 1, ran: 1 });
});

test("an abort in the middle keeps the results so far and the one before, starts no other case and frees the runner", async () => {
  const { resultOf, runAll, runOne } = await page();
  const cases = ["a.json", "b.json", "c.json"].map(file => caseAt(file));
  const [a, b, c] = cases as [SavedCase, SavedCase, SavedCase];
  runs.output = () => ({ ok: true });
  await runOne(b, signal);
  const aborting = new AbortController();
  runs.output = ({ input }) => {
    runs.output = undefined;
    return { ...input, ok: true };
  };
  const count = runAll(cases, aborting.signal);
  await settle();
  expect(resultOf(b)).toEqual({ status: "running" });
  aborting.abort();
  await settle();
  expect(resultOf(b)).toEqual({ status: "passed" });
  expect(await count).toEqual({ passed: 1, ran: 1 });
  expect(runs.bodies).toHaveLength(3);
  expect([a, b, c].map(each => resultOf(each).status)).toEqual(["passed", "passed", "not run"]);
  runs.output = () => ({ ok: true });
  expect(await runOne(c, signal)).toEqual({ passed: 1, ran: 1 });
});

test("a run that failed fails its case with its code and the call that failed", async () => {
  const { resultOf, runOne } = await page();
  const calls = [
    { id: "root", name: "a", at: 1, error: "tool" },
    { id: "c", parent: "root", name: "crm/get", at: 2, error: "tool" },
  ];
  const { run, events } = runOf(calls, "failed");
  runs.lose = () => Response.json({ run: { ...run, commit: "c0" }, events });
  await runOne(one, signal);
  expect(resultOf(one)).toEqual({ status: "failed", got: { error: "failed", target: "crm/get" } });
});

test("a refusal goes stale when any file of the draft it was started over changes, a case's included", async () => {
  const bad = "tasks/a/cases/bad.json";
  const { resultOf, runOne, typed } = await page();
  typed(bad, "{", undefined);
  const message = 'Overlay "tasks/a/cases/bad.json": Not a case: Expected JSON';
  runs.refuse = () => Response.json({ code: "invalid", message }, { status: 400 });
  await runOne(one, signal);
  const refused = { status: "failed", got: { reason: "The server refused this: invalid: " + message } };
  expect(resultOf(one)).toEqual(refused);
  // Stored, the draft is the same files.
  server.auto = true;
  await vi.advanceTimersByTimeAsync(1000);
  expect(server.held?.overlay).toEqual({ [bad]: "{" });
  expect(resultOf(one)).toEqual(refused);
  typed(bad, "{}", undefined);
  expect(resultOf(one)).toEqual({ status: "not run" });
});

test("a publish that empties the draft while its cases run leaves none of them out", async () => {
  const cases = ["a.json", "b.json", "c.json"].map(file => caseAt(file));
  server.held = { version: 1, overlay: Object.fromEntries(cases.map(({ path, text }) => [path, text])) };
  const { loadDraft, resultOf, runAll } = await page();
  const count = runAll(cases, signal);
  await settle();
  server.held = undefined;
  server.commit = "c1";
  runs.commit = "c1";
  await loadDraft();
  runs.end(0, { ok: true });
  runs.output = () => ({ ok: true });
  await vi.advanceTimersByTimeAsync(2000);
  expect(await count).toEqual({ passed: 3, ran: 3 });
  expect(cases.map(each => resultOf(each).status)).toEqual(["not run", "passed", "passed"]);
});

test("an edit of a published case that is reverted while it runs leaves the published text its earlier result", async () => {
  const { resultOf, runOne, typed } = await passedPage();
  runs.output = undefined;
  const edited = caseAt("one.json", "{}");
  typed(one.path, edited.text, one.text);
  const aborting = new AbortController();
  const count = runOne(edited, aborting.signal);
  await settle();
  typed(one.path, one.text, one.text);
  aborting.abort();
  expect(await count).toEqual({ passed: 0, ran: 0 });
  expect(resultOf(one)).toEqual({ status: "passed" });
});

test("a first replay that is cancelled leaves its case not run", async () => {
  const { resultOf, runOne } = await page();
  const aborting = new AbortController();
  const count = runOne(one, aborting.signal);
  await settle();
  expect(resultOf(one)).toEqual({ status: "running" });
  aborting.abort();
  expect(await count).toEqual({ passed: 0, ran: 0 });
  expect(resultOf(one)).toEqual({ status: "not run" });
});

test("a case the draft deletes before its turn still runs, with the text it was given", async () => {
  const cases = ["a.json", "b.json"].map(file => caseAt(file));
  const [a, b] = cases as [SavedCase, SavedCase];
  server.held = { version: 1, overlay: { [a.path]: a.text, [b.path]: b.text } };
  const { loadDraft, runAll } = await page();
  const count = runAll(cases, signal);
  await settle();
  server.held = { version: 2, overlay: { [a.path]: a.text, [b.path]: null } };
  await loadDraft();
  runs.end(0, { ok: true });
  runs.output = () => ({ ok: true });
  await vi.advanceTimersByTimeAsync(2000);
  expect(await count).toEqual({ passed: 2, ran: 2 });
  expect(runs.bodies).toHaveLength(2);
});

test("a listener that throws rejects the run and leaves the case with the result it had", async () => {
  const { resultOf, runOne, subscribe } = await passedPage();
  subscribe(
    vi.fn().mockImplementationOnce(() => {
      throw new Error("Broken view");
    }),
  );
  await expect(runOne(one, signal)).rejects.toThrow("Broken view");
  expect(resultOf(one)).toEqual({ status: "passed" });
  expect(await runOne(one, signal)).toEqual({ passed: 1, ran: 1 });
});
