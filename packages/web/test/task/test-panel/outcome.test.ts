import { expect, test } from "vitest";

import type {
  CallFinished,
  CallStarted,
  CallStartedMode,
  RunEvent,
  RunOutcome,
  RunStatus,
  RunSummary,
} from "@quasit/api";

import type { RunAnswer } from "../../../src/api/client.js";
import {
  againstText,
  answeredWord,
  endText,
  modeWord,
  resultCaption,
  resultLabel,
  stoppedLine,
} from "../../../src/task/test-panel/outcome.js";
import { callTree } from "../../../src/trace/call-tree.js";

const runId = "7491a7a5-0000-4000-8000-000000000000";
const answer = (status: RunStatus, events: RunEvent[], more: Partial<RunSummary> = {}): RunAnswer => ({
  run: { runId, task: "helpdesk/triage", startedAt: 1000, status, origin: "request", test: true, ...more },
  events,
});

const root: CallStarted = {
  type: "started",
  at: 1000,
  invocationId: "root",
  position: 0,
  name: "helpdesk/triage",
  driver: "typescript",
  revision: "r",
};
const tool = (id: string, name: string, mode: CallStartedMode): RunEvent => ({
  type: "started",
  at: 1001,
  invocationId: id,
  parentId: "root",
  position: 0,
  name,
  driver: "host",
  mode,
});
const done = (id: string, status: RunOutcome = "succeeded", more: Partial<CallFinished> = {}): RunEvent => ({
  type: "finished",
  at: 1002,
  invocationId: id,
  status,
  ...more,
});

test("a test names the version it ran, its number and its status", () => {
  expect(againstText("a5e101a9c3")).toBe("Published a5e101a");
  expect(againstText(undefined)).toBe("Working tree");
  expect(resultLabel(1, "succeeded")).toBe("Test 1, Succeeded");
  expect(resultLabel(3, "running")).toBe("Test 3, Running");
  expect(resultCaption(2, answer("succeeded", [], { commit: "a5e101a9c3" }))).toBe(
    "Test 2, succeeded, against Published a5e101a",
  );
  expect(resultCaption(2, answer("failed", [], { commit: "a5e101a9c3" }), true)).toBe(
    "Test 2, failed, against the draft",
  );
});

test("a test that failed is stopped at the first call to fail, by its text", () => {
  const refused = "Refused in a test run. Name it in live or give it an answer: kv/set";
  const events = [
    root,
    tool("get", "kv/get", "live"),
    tool("set", "kv/set", "refused"),
    done("get"),
    done("set", "failed", { error: "Refused", errorText: refused }),
    done("root", "failed", { error: "Tool failed" }),
  ];
  expect(stoppedLine(answer("failed", events))).toBe("Stopped: kv/set: " + refused);
  expect(stoppedLine(answer("succeeded", [root, done("root")]))).toBeUndefined();
});

test("a run that failed before its first call says how it ended", () => {
  const events = [{ type: "ended" as const, at: 1, status: "failed" as const, error: "a cycle of tasks" }];
  expect(stoppedLine(answer("failed", events))).toBe("The run ended with a cycle of tasks before its first call.");
});

test("the toast says how a test ended, the run it was recorded as and the live calls it made", () => {
  const events = [root, tool("g1", "kv/get", "live"), tool("g2", "kv/get", "live"), tool("s", "kv/set", "live")];
  expect(endText(1, answer("succeeded", events))).toBe(
    "Test 1 succeeded. Recorded as run 7491a7a5. It made 3 live calls: kv/get, kv/set.",
  );
  expect(endText(2, answer("failed", [root, tool("g1", "kv/get", "live")]))).toBe(
    "Test 2 failed. Recorded as run 7491a7a5. It made 1 live call: kv/get.",
  );
  expect(endText(3, answer("succeeded", [root, tool("m", "kv/get", "mocked")]))).toBe(
    "Test 3 succeeded. Recorded as run 7491a7a5.",
  );
  expect(endText(4, answer("cancelled", [root]))).toBe("Test 4 was cancelled. Recorded as run 7491a7a5.");
});

test("a call of a target the panel pinned reads Pinned, also when the server answered it as a fixed answer", () => {
  const run = answer("succeeded", [
    root,
    tool("a", "kv/get", "mocked"),
    tool("b", "kv/list", "mocked"),
    tool("c", "kv/set", "pinned"),
    tool("d", "kv/del", "live"),
    tool("e", "kv/put", "refused"),
    ...["a", "b", "c", "d"].map(id => done(id)),
    done("e", "failed"),
    done("root"),
  ]);
  const [top] = callTree(run.events, "succeeded");
  const calls = new Map((top?.children ?? []).map(call => [call.name, call]));
  const pinned = new Set(["kv/get", "kv/del", "kv/put"]);
  const word = (name: string) => {
    const call = calls.get(name);
    if (!call) {
      throw new Error("No call " + name);
    }
    return [answeredWord(call, pinned), modeWord(call, pinned)];
  };
  expect(word("kv/get")).toEqual(["Pinned", "Pinned"]);
  expect(word("kv/list")).toEqual(["Mocked", "Mocked"]);
  expect(word("kv/set")).toEqual(["Pinned", "Pinned"]);
  // A pinned target's call with another input was made or refused, not answered.
  expect(word("kv/del")).toEqual([undefined, "Live"]);
  expect(word("kv/put")).toEqual([undefined, "Refused"]);
  if (!top) {
    throw new Error("No root");
  }
  expect(modeWord(top, pinned)).toBe("Live");
});
