import { expect, it } from "vitest";

import {
  calls,
  hostedOutput,
  outline,
  patience,
  recordedStep,
  scriptOf,
  startRun,
} from "../../support/durable/hosted.ts";
import { failed, hostToKill, interrupted, succeeded } from "../../support/durable/killed.ts";

/** Less than what is skipped of a host's time, and far more than a run takes to come to its cut. */
const timeoutMs = 60_000;

/** The task files, one of whose tasks has that time. */
function limited(name: string, files: Record<string, string>) {
  const manifest = `tasks/${name}/task.yaml`;
  return { ...files, [manifest]: `${files[manifest] ?? ""}limits: { timeoutMs: ${String(timeoutMs)} }\n` };
}

const begun = ["0 5", "1 5:5:0:open", "2 5:5:0:enter"];
const childDone = [...begun, "3 5:5:0/0:open", "4 5:5:0/0:enter", "5 5:5:0/0:close"];
const inRoot = { reason: "ambiguous_stop", position: 1, path: "0", count: 1 };

it("a run killed after the time of a task that had ended says nothing of that time", async () => {
  const host = await hostToKill({ first: "1" });
  const files = {
    ...scriptOf("jobs/root", "await tools.child({});\nawait tools.late({});\nreturn {};", {
      child: "jobs/child",
      late: "desk/first",
    }),
    ...limited("jobs/child", scriptOf("jobs/child", "return { now: Date.now() };")),
  };
  const run = await host.start(files, { after: 7 });
  await host.stopped(run, "7 5:5:0/1:result");
  await host.saved(run, [...childDone, "6 5:5:0/1:call", "7 5:5:0/1:result"]);
  const { database } = host;
  const open = await recordedStep(database, run, 3, { kind: "open", path: "0/0" });
  const enter = await recordedStep(database, run, 4, { kind: "enter", path: "0/0" });
  const close = await recordedStep(database, run, 5, { kind: "close", path: "0/0" });
  expect(close).toMatchObject({ status: "succeeded", output: { now: open.at } });
  // The root lives on, and its next call is issued and answered after the time of the child.
  expect(enter.deadlineAt).toBe(enter.at + timeoutMs);
  const next = await recordedStep(database, run, 6, { kind: "open", path: "0/1" });
  expect(next.at).toBeGreaterThan(enter.deadlineAt);
  expect(next).not.toHaveProperty("timeRefusal");
  expect(calls(host.desk)).toEqual(["first"]);
  await host.kill();
  expect((await host.decisions()).ends).toEqual([interrupted(inRoot)]);
});

it("a run killed as its root runs out of time ends as that only once the end of the root is saved", async () => {
  const host = await hostToKill();
  const files = {
    ...scriptOf("jobs/root", "await tools.held({});\nreturn {};", { held: "jobs/child" }),
    ...scriptOf("jobs/child", "return {};"),
  };
  const open = await host.start(files, { before: 3 }, { timeoutMs });
  await host.saved(open, begun);
  await host.skipTime();
  await host.stopped(open, "3 5:5:0:close");
  expect(await outline(host.database, open)).toEqual(begun);
  const ended = await host.start(files, { after: 3 }, { timeoutMs });
  await host.saved(ended, begun);
  await host.skipTime();
  await host.stopped(ended, "3 5:5:0:close");
  expect(await outline(host.database, ended)).toEqual([...begun, "3 5:5:0:close"]);
  const close = await recordedStep(host.database, ended, 3, { kind: "close", path: "0" });
  expect(close).toMatchObject({ status: "failed", error: "timeout" });
  await host.kill();
  expect((await host.decisions()).ends).toEqual([interrupted(inRoot), failed("timeout")]);
});

/** A root whose only call is made once its time is over, and before any timer has said so. */
const calling = (target: string) => scriptOf("jobs/root", "await tools.late({});\nreturn {};", { late: target });

it("a run killed after a call was refused for time is interrupted by that call", async () => {
  const host = await hostToKill({ first: "1" });
  const { database, desk } = host;
  const refusedTool = [...begun, "3 5:5:0/0:call"];
  const unanswered = await host.start(calling("desk/first"), { before: 4 }, { timeoutMs });
  await host.stopped(unanswered, "4 5:5:0/0:result");
  await host.saved(unanswered, refusedTool);
  const answered = await host.start(calling("desk/first"), { before: 5 }, { timeoutMs });
  await host.stopped(answered, "5 5:5:0:close");
  await host.saved(answered, [...refusedTool, "4 5:5:0/0:result"]);
  const files = { ...calling("jobs/child"), ...scriptOf("jobs/child", "return {};") };
  const task = await host.start(files, { before: 4 }, { timeoutMs });
  await host.stopped(task, "4 5:5:0/0:close");
  await host.saved(task, [...begun, "3 5:5:0/0:open"]);
  for (const run of [unanswered, answered, task]) {
    const open = await recordedStep(database, run, 3, { kind: "open", path: "0/0" });
    expect(open).toMatchObject({ timeRefusal: true });
  }
  const result = await recordedStep(database, answered, 4, { kind: "result", path: "0/0" });
  expect(result).toMatchObject({ status: "failed", error: "timeout" });
  expect(calls(desk)).toEqual([]);
  await host.kill();
  const atCall = { position: 3, path: "0/0", count: 1 };
  expect((await host.decisions()).ends).toEqual([
    interrupted({ reason: "unanswered_call", ...atCall }),
    interrupted({ reason: "time_refusal", ...atCall }),
    interrupted({ reason: "time_refusal", ...atCall }),
  ]);
});

it("a run killed after its time cut off a call is interrupted by that and not by the task it cancelled", async () => {
  const host = await hostToKill({ first: "1" });
  const { database, desk } = host;
  desk.hold("first");
  const files = {
    ...scriptOf("jobs/root", "await Promise.allSettled([tools.first({}), tools.child({})]);\nreturn {};", {
      first: "desk/first",
      child: "jobs/child",
    }),
    ...scriptOf("jobs/child", "return {};"),
  };
  const run = await host.start(files, { before: 7 }, { timeoutMs });
  await expect.poll(() => calls(desk), patience).toEqual(["first"]);
  await host.saved(run, [...begun, "3 5:5:0/0:call", "5 5:5:0/1:open"]);
  await host.skipTime();
  await host.stopped(run, "7 5:5:0:close");
  // The child was closed without its entry.
  expect(await outline(database, run)).toEqual([
    ...begun,
    ...["3 5:5:0/0:call", "4 5:5:0/0:result", "5 5:5:0/1:open", "6 5:5:0/1:close"],
  ]);
  const result = await recordedStep(database, run, 4, { kind: "result", path: "0/0" });
  expect(result).toMatchObject({ status: "failed", error: "timeout" });
  const close = await recordedStep(database, run, 6, { kind: "close", path: "0/1" });
  expect(close).toMatchObject({ status: "cancelled", error: "cancelled" });
  await host.kill();
  expect((await host.decisions()).ends).toEqual([
    interrupted({ reason: "timeout", position: 4, path: "0/0", count: 1 }),
  ]);
});

it("a run killed after its root caught a timeout has the root's result only once that is saved", async () => {
  const host = await hostToKill();
  const files = {
    ...scriptOf("jobs/root", `return { slow: await tools.slow({}).catch(() => "caught") };`, { slow: "jobs/slow" }),
    ...limited("jobs/slow", scriptOf("jobs/slow", "return { fast: true };")),
  };
  const open = await host.start(files, { before: 6 });
  await host.stopped(open, "6 5:5:0:close");
  await host.saved(open, childDone);
  const ended = await host.start(files, { after: 6 });
  await host.stopped(ended, "6 5:5:0:close");
  await host.saved(ended, [...childDone, "6 5:5:0:close"]);
  for (const run of [open, ended]) {
    const close = await recordedStep(host.database, run, 5, { kind: "close", path: "0/0" });
    expect(close).toMatchObject({ status: "failed", error: "timeout" });
  }
  await host.kill();
  const { ends, next } = await host.decisions();
  expect(ends).toEqual([
    interrupted({ reason: "timeout", position: 5, path: "0/0", count: 1 }),
    succeeded({ slow: "caught" }),
  ]);
  // On the host that ended them the same child is in time.
  const other = await host.admit(files);
  await startRun(next, other);
  expect(await hostedOutput(next, other.id)).toEqual({ slow: { fast: true } });
});
