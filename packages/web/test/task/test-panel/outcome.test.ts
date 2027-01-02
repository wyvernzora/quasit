import { expect, test } from "vitest";

import { TestCallBox } from "../../../src/task/test-panel/call-box.js";
import { resultCaption, stoppedLine } from "../../../src/task/test-panel/outcome.js";
import { resultButtons } from "../../../src/task/test-panel/result-buttons.js";
import { callsOf } from "../../../src/trace/saved-calls.js";
import { markup, textOf } from "../../support/markup.js";
import { calledAs, toldRun } from "../../support/told-runs.js";

test("a test says what stopped it: the call that failed first, and not the one that made it", () => {
  const failed = (path: string, name: string, finishedAt: number, children = [] as ReturnType<typeof calledAs>[]) =>
    calledAs(path, { ...{ name, driver: "mcp", status: "failed", error: "tool", finishedAt }, children });
  const first = failed("0/1", "caller", 200, [failed("0/1/1", "first", 200)]);
  const tree = { calls: [failed("0", "root", 300, [first, failed("0/2", "late", 300)])] };
  expect(stoppedLine(toldRun({ status: "failed" }, { tree }))).toBe("Stopped: first: tool");
  for (const status of ["running", "succeeded", "skipped", "cancelled"] as const) {
    expect(stoppedLine(toldRun({ status }, { tree }))).toBeUndefined();
  }
  const untimed = calledAs("0/0", { name: "mail/send", status: "failed", error: "tool", driver: "host" });
  const calls = [failed("0", "root", 300, [untimed])];
  expect(stoppedLine(toldRun({ status: "failed" }, { tree: { calls } }))).toBe("Stopped: mail/send: tool");
  expect(stoppedLine(toldRun({ status: "failed" }, { tree: { calls: [], error: "input" } }))).toBe("Stopped: input");
});

test("a call of a test says that its effect is not known", () => {
  const [call = expect.fail()] = callsOf({ calls: [calledAs("0", { status: "cancelled", uncertainEffect: true })] });
  expect(textOf(markup(TestCallBox, { call }))).toContain("It is not known whether this call changed something");
});

test("the button of a test tells a run that is gone from one that was not read, and from one that goes on", () => {
  const tests = ["going", "odd", "gone", "new"].map((runId, index) => ({
    n: index + 1,
    runId,
    versionId: "v",
    answers: [],
  }));
  const failure = { error: "offline", retry: () => undefined };
  const html = markup(resultButtons, {
    ...{ tests: tests.reverse(), selected: undefined, setPicked: () => undefined },
    answers: new Map([["going", toldRun({ status: "running" })]]),
    failures: new Map([
      ["odd", { ...failure, isGone: false }],
      ["gone", { ...failure, isGone: true }],
    ]),
  });
  expect(textOf(html).trim()).toMatch(/^Test 1, Running +Test 2, Not read +Test 3, Gone +Test 4, Reading$/);
});

test("a test says of which version it is once the draft has another", () => {
  const test = { n: 2, runId: "r1", versionId: "0a1b2c3d-4", answers: [] };
  expect(resultCaption(test, "succeeded", "0a1b2c3d-4")).toBe("Test 2, succeeded, against the draft");
  expect(resultCaption(test, "failed", "other")).toMatch(/^Test 2, failed, against version 0a1b2c3d, /);
});
