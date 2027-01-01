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
import { answeredWord, modeWord } from "../../../src/task/test-panel/outcome.js";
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
