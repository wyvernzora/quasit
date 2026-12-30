import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { fakeDrafts, settle } from "../support/fake-drafts.js";
import { answerOf, holdTasks, taskAt, type TasksRequest } from "../support/fake-tasks.js";

let server: ReturnType<typeof fakeDrafts>;
let requests: TasksRequest[];

/** A page loaded afresh, which has read the commit and the draft, with the tasks it holds by their directories. */
async function page() {
  vi.resetModules();
  const working = await import("../../src/tasks/working.js");
  const draft = await import("../../src/draft/store.js");
  const { readPublished } = await import("../../src/version/published.js");
  await readPublished();
  const shown = () => {
    const { data, published, ...rest } = working.workingState();
    const paths = (answer: typeof data) => answer?.tasks.map(({ path }) => path);
    return { data: paths(data), published: paths(published), ...rest };
  };
  return { ...working, ...draft, readPublished, shown };
}

const pause = () => vi.advanceTimersByTimeAsync(1000);
const change = { "tasks/a/task.ts": "a1" };

beforeEach(() => {
  vi.useFakeTimers();
  server = fakeDrafts();
  server.auto = true;
  requests = holdTasks();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("nothing is asked until the draft is read; an empty one asks once for Published's tasks", async () => {
  const { loadDraft, shown } = await page();
  expect(requests).toHaveLength(0);
  await loadDraft();
  expect(requests.map(({ overlay }) => overlay)).toEqual([undefined]);
  requests[0]?.answer("tasks/a");
  await settle();
  expect(shown()).toEqual({ data: ["tasks/a"], published: ["tasks/a"], settled: true });
});

test("a server without drafts, and one whose draft cannot be read, are asked for Published's tasks", async () => {
  server.off = true;
  const without = await page();
  await without.loadDraft();
  expect(requests.map(({ overlay }) => overlay)).toEqual([undefined]);
  server.off = false;
  server.holdReads = true;
  requests.length = 0;
  const unread = await page();
  void unread.loadDraft();
  await settle();
  server.reads[0]?.drop();
  await settle();
  expect(requests.map(({ overlay }) => overlay)).toEqual([undefined]);
});

test("a draft with files asks for the tasks under them, and for Published's own beside them", async () => {
  server.held = { version: 1, overlay: change };
  const { loadDraft, shown } = await page();
  await loadDraft();
  expect(requests.map(({ overlay }) => overlay)).toEqual([undefined, change]);
  requests[1]?.answer("tasks/a", "tasks/new");
  requests[0]?.answer("tasks/a");
  await settle();
  expect(shown()).toEqual({ data: ["tasks/a", "tasks/new"], published: ["tasks/a"], settled: true });
});

test("a stored change asks again and a keystroke or the same draft read again does not", async () => {
  server.held = { version: 1, overlay: change };
  const { loadDraft, typed, shown } = await page();
  await loadDraft();
  requests[0]?.answer("tasks/a");
  requests[1]?.answer("tasks/a");
  await settle();
  typed("tasks/b/task.yaml", "b1", undefined);
  await loadDraft();
  await vi.advanceTimersByTimeAsync(400);
  expect(requests).toHaveLength(2);
  expect(shown().settled).toBe(true);
  await pause();
  expect(requests.slice(2).map(({ overlay }) => overlay)).toEqual([{ ...change, "tasks/b/task.yaml": "b1" }]);
  expect(shown()).toEqual({ data: ["tasks/a"], published: ["tasks/a"], settled: false });
  await loadDraft();
  expect(requests).toHaveLength(3);
});

test("another deployed commit drops what was read before it and asks again", async () => {
  const { loadDraft, readPublished, shown } = await page();
  await loadDraft();
  requests[0]?.answer("tasks/a");
  await settle();
  server.commit = "c1";
  await readPublished();
  expect(requests).toHaveLength(2);
  expect(shown()).toEqual({ data: undefined, published: undefined, settled: false });
});

test("an answer for an older state of the draft is dropped, also when it comes last", async () => {
  const { loadDraft, typed, shown } = await page();
  await loadDraft();
  typed("tasks/b/task.yaml", "b1", undefined);
  await pause();
  expect(requests).toHaveLength(3);
  requests[1]?.answer("tasks/a");
  requests[2]?.answer("tasks/a", "tasks/b");
  await settle();
  requests[0]?.answer("tasks/late");
  await settle();
  expect(shown()).toEqual({ data: ["tasks/a", "tasks/b"], published: ["tasks/a"], settled: true });
});

test("a manifest that stops loading leaves every other task current, and is a task again once repaired", async () => {
  const { shownTasks } = await import("../../src/tasks/drafted.js");
  server.held = { version: 1, overlay: change };
  const { loadDraft, typed, workingState } = await page();
  const rows = () => shownTasks(workingState(), new Map())?.tasks.map(({ name, description }) => [name, description]);
  await loadDraft();
  requests[0]?.answer("tasks/a", "tasks/b");
  requests[1]?.answer("tasks/a", "tasks/b");
  await settle();
  typed("tasks/b/task.yaml", "driver: [", undefined);
  await pause();
  const current = { ...taskAt("tasks/a"), description: "Described anew" };
  requests[2]?.send(answerOf([current], { path: "tasks/b", message: "tasks/b/task.yaml: Flow sequence" }));
  await settle();
  expect(rows()).toEqual([
    ["a", "Described anew"],
    ["b", "b/task.yaml: Flow sequence"],
  ]);
  expect(workingState().error).toBeUndefined();
  typed("tasks/b/task.yaml", "driver: typescript", undefined);
  await pause();
  requests[3]?.answer("tasks/a", "tasks/b");
  await settle();
  expect(rows()?.map(([name]) => name)).toEqual(["a", "b"]);
});

test("what describes the deployed commit is told no tasks while one of them does not load", async () => {
  const { publishedTasks } = await page();
  const broken = publishedTasks();
  requests[0]?.send(
    answerOf([taskAt("tasks/a")], { path: "tasks/b", message: "3604fa611eaa:tasks/b/task.yaml: Invalid YAML" }),
  );
  await expect(broken).rejects.toThrow(/^tasks\/b\/task\.yaml: Invalid YAML$/);
  const whole = publishedTasks();
  requests[1]?.answer("tasks/a");
  expect((await whole).tasks).toEqual([taskAt("tasks/a")]);
});

test("a refusal keeps the last tasks and says why, until a read succeeds", async () => {
  server.held = { version: 1, overlay: change };
  const { loadDraft, reloadTasks, typed, shown } = await page();
  await loadDraft();
  requests[0]?.answer("tasks/a");
  requests[1]?.answer("tasks/a", "tasks/new");
  await settle();
  typed("mounts.yaml", "[", undefined);
  await pause();
  requests[2]?.refuse(400, "invalid", "mounts.yaml: Flow sequence");
  await settle();
  const refused = {
    data: ["tasks/a", "tasks/new"],
    published: ["tasks/a"],
    error: "invalid: mounts.yaml: Flow sequence",
    settled: true,
  };
  expect(shown()).toEqual(refused);
  reloadTasks();
  expect(shown()).toEqual(refused);
  requests[3]?.answer("tasks/a");
  requests[4]?.answer("tasks/a");
  await settle();
  expect(shown()).toEqual({ data: ["tasks/a"], published: ["tasks/a"], settled: true });
});

test("a refusal with no tasks held falls back to Published's, and one of both holds none", async () => {
  server.held = { version: 1, overlay: change };
  const { loadDraft, reloadTasks, shown } = await page();
  await loadDraft();
  requests[0]?.refuse(503, "unavailable");
  requests[1]?.refuse(403, "overlays_off");
  await settle();
  const error = "The server was started without --overlays, so it does not read them with the draft’s changes";
  expect(shown()).toEqual({ data: undefined, published: undefined, error, settled: true });
  reloadTasks();
  requests[2]?.answer("tasks/a");
  requests[3]?.refuse(400, "invalid");
  await settle();
  expect(shown()).toEqual({ data: ["tasks/a"], published: ["tasks/a"], error: "invalid", settled: true });
});
