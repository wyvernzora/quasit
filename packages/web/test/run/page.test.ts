import { afterEach, expect, test, vi } from "vitest";

import type { RunCall, SavedRun, ToldRun } from "@quasit/api/internal";

import { ReadRunPage } from "../../src/run/page.js";
import { markup, textOf } from "../support/markup.js";
import { refusal, savedApi } from "../support/saved-api.js";
import { calledAs, toldRun } from "../support/told-runs.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const drawn = (told: ToldRun | "gone") =>
  markup(ReadRunPage, { runId: "r1", told, invocationId: undefined, error: undefined });
const shown = (told: ToldRun) => textOf(drawn(told));
const shownCall = (call: Partial<RunCall>) => shown(toldRun({}, { tree: { calls: [calledAs("0", call)] } }));

test("a run of which not everything is told says what is missing, and one that goes on does not", () => {
  const tree = { calls: [calledAs("0")], incomplete: true as const };
  const rows: readonly (readonly [ToldRun["incomplete"], string])[] = [
    [["limit"], "The run did more than is shown here. This is only its beginning."],
    [["missing_end"], "The run has ended, and it is not known how it or one of its calls did."],
    [["contradiction"], "What was kept of this run does not agree with itself, so calls can be missing here."],
    [[], "Something of this run is missing here."],
  ];
  for (const [incomplete, text] of rows) {
    expect(shown(toldRun({}, { incomplete, tree }))).toContain(text);
  }
  const goingOn = toldRun({ status: "running" }, { incomplete: ["active"] });
  expect(shown(goingOn)).not.toMatch(/missing|not known/);
});

test("content that is not there says why, and a call says that its effect is not known", () => {
  const rows: readonly (readonly [Partial<RunCall>, string])[] = [
    [{ status: "failed", error: "input" }, "No input: the call was refused before it had one."],
    [{ incomplete: true }, "The input is not told."],
    [{ incomplete: true }, "Something of this call is missing, or does not agree with the rest."],
    [{}, "The output is not told."],
    [{ status: "unfinished" }, "Still running."],
    [{ status: "unfinished" }, " so far."],
    [{ status: "unfinished", incomplete: true }, "No output is told, and it is not known how the call ended."],
    [{ uncertainEffect: true }, "It is not known whether this call changed something outside of the run."],
    [{ driver: "http" }, "How long it took is not recorded."],
    [{ driver: "inference" }, "None: the model was not asked."],
    [
      { driver: "inference", children: [{ kind: "turn", index: 0, attempt: 0, at: 1 }] },
      "Not shown: the settings have to capture conversations when a run starts, and still when it is looked at.",
    ],
  ];
  for (const [call, text] of rows) {
    expect(shownCall(call)).toContain(text);
  }
});

test("only a call of a model has tokens", () => {
  const usage = { complete: false };
  expect(shownCall({ usage })).not.toContain("Tokens");
  expect(shownCall({ driver: "inference", usage })).toContain("Tokens");
});

test("how a run stands or ended is told where its status does not", () => {
  const rows: readonly (readonly [Partial<SavedRun>, string])[] = [
    [{ status: "failed", cause: "timeout" }, "The run was stopped at its time limit."],
    [{ status: "failed", cause: "stopped_unknown" }, "The run was stopped, and it is not known by what."],
    [{ status: "skipped", skipReason: "no mail" }, "The run did nothing, on purpose: no mail"],
    [{ status: "blocked", rawStatus: "ODD" }, "The server does not know the state of this run: ODD"],
  ];
  for (const [run, text] of rows) {
    expect(shown(toldRun(run))).toContain(text);
  }
});

test("what a run without calls says goes by its status and by what is missing of it", () => {
  const lost = "The run has ended, and it is not known how it or one of its calls did.";
  const odd = "What was kept of this run does not agree with itself, so calls can be missing here.";
  const early = "The run ended before its first call.";
  const waited = "The run was stopped before its first call.";
  const all = [lost, odd, early, waited];
  const rows: readonly (readonly [SavedRun["status"], ToldRun["incomplete"], RunCall[], readonly string[]])[] = [
    ["cancelled", ["missing_end"], [], [waited]],
    ["failed", ["missing_end"], [], [early]],
    ["succeeded", ["missing_end"], [], [lost]],
    ["cancelled", ["contradiction"], [], [odd]],
    ["failed", ["contradiction"], [], [odd]],
    ["cancelled", ["missing_end"], [calledAs("0")], [lost]],
    ["failed", ["missing_end"], [calledAs("0")], [lost]],
    ["queued", ["active"], [], []],
  ];
  const told = rows.map(([status, incomplete, calls]) =>
    shown(toldRun({ status }, { incomplete, tree: { calls, incomplete: true } })),
  );
  expect(told.map(text => all.filter(words => text.includes(words)))).toEqual(rows.map(([, , , words]) => words));
});

test("a run that is not there any more says so, without the buttons that a run has", async () => {
  savedApi({ "/v2/runs/r1": () => refusal(404) });
  const { readRun } = await import("../../src/run/read.js");
  const gone = drawn(await readRun("r1"));
  expect(textOf(gone)).toContain("There is no run with this ID, or not any more.");
  expect(gone).not.toContain("<button");
  savedApi({ "/v2/runs/r1": () => refusal(503) });
  const { readRun: readAgain } = await import("../../src/run/read.js");
  await expect(readAgain("r1")).rejects.toMatchObject({ code: "unavailable" });
});

test("a test run says that its calls can have been answered by the test", () => {
  const words = "The test can have answered its calls in place of the tools.";
  expect(shown(toldRun({ test: true }))).toContain(words);
  expect(shown(toldRun())).not.toContain(words);
});

test("no button that is disabled says that it is not", () => {
  const unproven = { state: "unproven", reason: "damaged" } as const;
  const page = drawn(toldRun({}, { selection: unproven }));
  expect(page).toContain('disabled=""');
  expect(page).not.toContain('aria-disabled="false"');
});

test("the code is not told where the tasks of a run are not", () => {
  const unread = toldRun({}, { selection: { state: "unproven", reason: "unavailable" } });
  expect(shown(unread)).toContain("What this run was started with could not be read in time.");
});

test("damage of what a run was started with is told where there is no call to tell it with", () => {
  const selection = { state: "unproven", reason: "damaged" } as const;
  const told = shown(toldRun({}, { selection, tree: { calls: [] } }));
  expect(told).toContain("What was kept of what this run was started with is damaged.");
});
