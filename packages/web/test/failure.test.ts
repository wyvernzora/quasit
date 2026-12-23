import { expect, test } from "vitest";

import { ancestors, completedBeforeFailure, failurePath, findCall, runFailure } from "../src/failure.js";
import { rowLabel } from "../src/row-text.js";
import { callTree, type RunEvent } from "../src/trace.js";

import { corrected, failedAfterEffect, inProgress } from "./traces.js";

const names = (calls: readonly { name: string }[]) => calls.map(call => call.name);
const failed = callTree(failedAfterEffect, "failed");

test("the failure path runs from the root through each failed call to where the failure began", () => {
  expect(names(failurePath(failed))).toEqual(["support/route-ticket", "support/notify", "chat/post"]);
  // The refused note failed below a call that succeeded, which caught it.
  expect(names(failurePath(callTree(corrected, "succeeded")))).toEqual([]);
});

test("calls to a host or connection that succeeded for real below a failed call are flagged once each", () => {
  // The pinned read and the mocked send were answered by the plan, so they did nothing.
  expect(names(completedBeforeFailure(failed))).toEqual(["tickets/route", "kv/set"]);
  expect(completedBeforeFailure(callTree(corrected, "succeeded"))).toEqual([]);
  // Outside a test run nothing is answered, so every call that succeeded may have had its effect.
  const real = failedAfterEffect.map(({ ...event }) => {
    if (event.type === "started") delete (event as { mode?: string }).mode;
    return event;
  });
  expect(names(completedBeforeFailure(callTree(real, "failed")))).toEqual([
    "tickets/get",
    "tickets/route",
    "kv/set",
    "mail/send",
  ]);
});

test("a run that is no longer running leaves its unfinished calls on the path; a running one has none", () => {
  expect(failurePath(callTree(inProgress, "running"))).toEqual([]);
  expect(names(failurePath(callTree(inProgress, "interrupted")))).toEqual([
    "support/route-ticket",
    "support/classify-message",
  ]);
});

test("of broken siblings the path takes the one that failed over one cancelled, then the one that ended first", () => {
  const start = (id: string, name: string): RunEvent => ({
    type: "started",
    at: 0,
    invocationId: id,
    ...(id !== "root" && { parentId: "root" }),
    name,
    driver: "typescript",
    revision: "r",
  });
  const end = (id: string, at: number, status: "failed" | "cancelled"): RunEvent => ({
    type: "finished",
    at,
    invocationId: id,
    status,
  });
  const events = [start("root", "a"), start("x", "x"), start("y", "y"), start("z", "z")];
  const tail = [end("x", 5, "cancelled"), end("y", 9, "failed"), end("z", 7, "failed"), end("root", 10, "failed")];
  expect(names(failurePath(callTree([...events, ...tail], "failed")))).toEqual(["a", "z"]);
});

test("a call is found by its ID with the calls above it", () => {
  expect(ancestors(failed, "post")).toEqual(["root", "notify"]);
  expect(ancestors(failed, "root")).toEqual([]);
  expect(ancestors(failed, "nobody")).toBeUndefined();
  expect(findCall(failed, "kv")?.name).toBe("kv/set");
});

test("a row's accessible name says everything it shows in words", () => {
  const post = findCall(failed, "post");
  if (!post) throw new Error("Missing chat/post");
  expect(rowLabel(post, { onPath: true, origin: true, completed: false })).toBe(
    "chat/post, mcp, failed, 1 ms, tool, test mode refused, bound without its connection unlisted, failure began here",
  );
  const write = findCall(failed, "write");
  if (!write) throw new Error("Missing tickets/route");
  expect(rowLabel(write, { onPath: false, origin: false, completed: true })).toBe(
    "tickets/route, mcp, succeeded, 6 ms, test mode live, completed before the failure",
  );
});

test("of failed siblings that end in the same millisecond, the one whose finish the trace records first began it", () => {
  const start = (id: string, at: number): RunEvent => ({
    type: "started",
    at,
    invocationId: id,
    ...(id !== "root" && { parentId: "root" }),
    name: id,
    driver: "typescript",
    revision: "r",
  });
  const end = (id: string): RunEvent => ({ type: "finished", at: 50, invocationId: id, status: "failed" });
  const events = [start("root", 0), start("A", 10), start("B", 20), end("B"), end("A"), end("root")];
  expect(names(failurePath(callTree(events, "failed")))).toEqual(["root", "B"]);
});

test("an interrupted run names no failure origin, and lists the calls still open when it was cut off", () => {
  const start = (id: string, parentId?: string): RunEvent => ({
    type: "started",
    at: 0,
    invocationId: id,
    ...(parentId && { parentId }),
    name: id,
    driver: "typescript",
    revision: "r",
  });
  const events = [
    start("root"),
    start("caught", "root"),
    { type: "finished", at: 5, invocationId: "caught", status: "failed", error: "tool" } as RunEvent,
    start("open", "root"),
  ];
  const interrupted = runFailure(callTree(events, "interrupted"), "interrupted");
  expect([names(interrupted.path), names(interrupted.open)]).toEqual([[], ["root", "open"]]);
  // A run that failed keeps its failure path and lists nothing as open.
  expect(names(runFailure(failed, "failed").path)).toEqual(["support/route-ticket", "support/notify", "chat/post"]);
  expect(runFailure(failed, "failed").open).toEqual([]);
});
