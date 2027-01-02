import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { detailReader, detailReads, readingText, runDetail, unreadText } from "../../src/notifications/details.js";
import { calledAs, toldRun } from "../support/told-runs.js";

test("a failed run's detail is its first call to fail and the tool's text, or else what its page says of its end", () => {
  const failed = (path: string, name: string, errorText?: string) =>
    calledAs(path, { name, driver: "mcp", status: "failed", error: "tool", ...(errorText && { errorText }) });
  const calls = [failed("0/0", "mail/send", "503 Service Unavailable"), failed("0/1", "mail/list")];
  const root = calledAs("0", { status: "failed", error: "tool", children: calls });
  const told = (...called: (typeof root)[]) => toldRun({ status: "failed" }, { tree: { calls: called } });
  expect(runDetail(told(root))).toBe("mail/send: 503 Service Unavailable");
  expect(runDetail(told({ ...root, children: [] }))).toBe("route: tool");
  expect(runDetail(told())).toBe("The run ended before its first call.");
  expect(runDetail("gone")).toBe("The run is not there any more.");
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
      new Promise<string>((resolve, reject) => {
        waiting.push(() => {
          if (bad.includes(runId)) {
            reject(new Error("404"));
          } else {
            resolve(runId + ": timeout");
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
  expect(it.snapshot().get("a")).toBeUndefined();
  await settle();
  expect(load.mock.calls.map(([id]) => id)).toEqual(ids);
  expect(it.snapshot().get("a")).toBe("a: timeout");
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
  expect(it.snapshot().get("f")).toBe("f: timeout");
});

test("each run's trace is read once while the page is loaded, and a failed read says so", async () => {
  const { it, load, settle } = reader(["constructor"]);
  it.want(["__proto__", "constructor"]);
  await settle();
  it.want(["__proto__", "constructor", "toString"]);
  await settle();
  expect(load.mock.calls.map(([id]) => id)).toEqual(["__proto__", "constructor", "toString"]);
  expect(it.snapshot().get("__proto__")).toBe("__proto__: timeout");
  expect(it.snapshot().get("constructor")).toBe(unreadText);
  expect(it.snapshot().get("hasOwnProperty")).toBeUndefined();
  expect(readingText).toBe("Reading the run…");
  expect(unreadText).toBe("The run could not be read.");
});
