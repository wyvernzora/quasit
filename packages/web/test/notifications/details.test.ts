import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { CallFinished, CallStarted, RunEvent } from "@quasit/api";

import type { RunAnswer } from "../../src/api/client.js";
import { detailReader, detailReads, readingText, runDetail, unreadText } from "../../src/notifications/details.js";

/** A failed run of a workflow, its events in the order given. */
const failed = (events: RunEvent[]): RunAnswer => ({
  run: {
    runId: "7f3a9c2e-0000-4000-8000-000000000000",
    task: "helpdesk/triage",
    startedAt: 0,
    status: "failed",
    origin: "trigger",
  },
  events,
});
const root: CallStarted = {
  type: "started",
  at: 1,
  invocationId: "root",
  position: 0,
  name: "helpdesk/triage",
  driver: "typescript",
  revision: "r",
};
const tool = (id: string, name: string, more: Partial<CallStarted> = {}): RunEvent => ({
  type: "started",
  at: 2,
  invocationId: id,
  parentId: "root",
  position: 0,
  name,
  driver: "http",
  ...more,
});
const done = (id: string, more: Partial<CallFinished> = {}): RunEvent => ({
  type: "finished",
  at: 3,
  invocationId: id,
  status: "succeeded",
  ...more,
});
const fail = (id: string, error: string, more: Partial<CallFinished> = {}) =>
  done(id, { status: "failed", error, ...more });

test("a failed run's detail is its first call to fail and the tool's text, as the run page words it", () => {
  const events = [
    root,
    tool("get", "zendesk/get", { readOnly: true }),
    tool("note", "zendesk/add_comment"),
    done("get"),
    fail("note", "tool", { errorText: "failed after 3 attempts: 503 Service Unavailable" }),
    fail("root", "tool"),
  ];
  expect(runDetail(failed(events))).toBe("zendesk/add_comment: failed after 3 attempts: 503 Service Unavailable");
  const coded = [root, tool("note", "zendesk/add_comment"), fail("note", "timeout"), fail("root", "tool")];
  expect(runDetail(failed(coded))).toBe("zendesk/add_comment: timeout");
});

test("a call cancelled on the way does not hide the call that failed", () => {
  const events = [
    root,
    tool("slow", "zendesk/get"),
    done("slow", { status: "cancelled", error: "cancelled" }),
    fail("root", "timeout"),
  ];
  expect(runDetail(failed(events))).toBe("triage: timeout");
});

test("the detail says a write had completed only when the run page's banner would", () => {
  const wrote = [
    root,
    tool("put", "zendesk/request"),
    tool("note", "alerts/request"),
    done("put"),
    fail("note", "tool", { errorText: "503 Service Unavailable." }),
    fail("root", "tool"),
  ];
  expect(runDetail(failed(wrote))).toBe("alerts/request: 503 Service Unavailable. A write had already completed.");
  const unended = [root, tool("put", "zendesk/request"), done("put"), fail("root", "output_invalid")];
  expect(runDetail(failed(unended))).toBe("triage: output_invalid. A write had already completed.");
  const read = [root, tool("get", "zendesk/get", { readOnly: true }), done("get"), fail("root", "output_invalid")];
  expect(runDetail(failed(read))).toBe("triage: output_invalid");
  const mocked = [
    root,
    tool("put", "zendesk/request", { mode: "mocked" }),
    done("put"),
    fail("root", "output_invalid"),
  ];
  expect(runDetail(failed(mocked))).toBe("triage: output_invalid");
  const unfinished = [root, tool("put", "zendesk/request"), fail("put", "timeout"), fail("root", "tool")];
  expect(runDetail(failed(unfinished))).toBe("zendesk/request: timeout");
});

test("a run that failed before its first call says how it ended", () => {
  const events = [{ type: "ended" as const, at: 1, status: "failed" as const, error: "unavailable" }];
  expect(runDetail(failed(events))).toBe("The run ended with unavailable before its first call.");
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A reader whose reads wait until `settle` answers them, a run named in `bad` failing. */
function reader(bad: readonly string[] = []) {
  const waiting: (() => void)[] = [];
  const load = vi.fn(
    (runId: string) =>
      new Promise<RunAnswer>((resolve, reject) => {
        waiting.push(() => {
          if (bad.includes(runId)) {
            reject(new Error("404"));
          } else {
            resolve(failed([{ ...root, name: "t/" + runId }, fail("root", "timeout")]));
          }
        });
      }),
  );
  const settle = async () => {
    for (const answer of waiting.splice(0)) {
      answer();
    }
    await vi.advanceTimersByTimeAsync(0);
  };
  return { it: detailReader(load), load, settle };
}

test("traces are read at most five at a time, in the order the rows ask for them", async () => {
  const { it, load, settle } = reader();
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  it.want(ids);
  expect(detailReads).toBe(5);
  expect(load.mock.calls.map(([id]) => id)).toEqual(["a", "b", "c", "d", "e"]);
  expect(it.detail("a")).toBe(readingText);
  await settle();
  expect(load.mock.calls.map(([id]) => id)).toEqual(ids);
  expect(it.detail("a")).toBe("a: timeout");
});

test("a run waiting its turn is not read once its row is no longer wanted, and is read when it is again", async () => {
  const { it, load, settle } = reader();
  it.want(["a", "b", "c", "d", "e", "f"]);
  it.want([]);
  await settle();
  expect(load.mock.calls.map(([id]) => id)).toEqual(["a", "b", "c", "d", "e"]);
  it.want(["f", "a"]);
  await settle();
  expect(load.mock.calls.map(([id]) => id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  expect(it.detail("f")).toBe("f: timeout");
});

test("each run's trace is read once while the page is loaded, and a failed read says so", async () => {
  const { it, load, settle } = reader(["constructor"]);
  it.want(["__proto__", "constructor"]);
  await settle();
  it.want(["__proto__", "constructor", "toString"]);
  await settle();
  expect(load.mock.calls.map(([id]) => id)).toEqual(["__proto__", "constructor", "toString"]);
  expect(it.detail("__proto__")).toBe("__proto__: timeout");
  expect(it.detail("constructor")).toBe(unreadText);
  expect(it.detail("hasOwnProperty")).toBe(readingText);
  expect(readingText).toBe("Reading the run…");
  expect(unreadText).toBe("The run could not be read.");
});
