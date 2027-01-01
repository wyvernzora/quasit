import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { CancelAnswer } from "@quasit/api/internal";

import { stillOn, stopText } from "../../src/run/commands.js";
import { markup, textOf } from "../support/markup.js";
import { refusal, savedApi, workspaceOf } from "../support/saved-api.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const repeat = { taskId: "t1", input: { ticket: 1 } };

test("a stop that came too late says so, and one that was carried out says nothing", () => {
  const asked = { state: "recorded", requestedAt: 1 } as const;
  const textFor = (told: CancelAnswer, status: string) =>
    stopText({ state: "completed", answer: { state: "completed", told } }, status);
  const tooLate = "Too late: the run had ended before it could be stopped.";
  expect(textFor({ state: "ended" }, "succeeded")).toBe(tooLate);
  expect(textFor({ ...asked, resolution: "lost" }, "running")).toBe(tooLate);
  expect(textFor(asked, "succeeded")).toBe(tooLate);
  expect(textFor(asked, "running")).toMatch(/^The run is asked to stop\./);
  expect(textFor(asked, "cancelled")).toBeUndefined();
});

test("a run that is not started again says what is in its way", async () => {
  const refusals = [{ code: "input_refused", kind: "task", id: "t1" }];
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf()),
    "/v2/runs": () => Response.json({ code: "rejected", refusals }, { status: 422 }),
  });
  const { againCommand, againText, rerun } = await import("../../src/run/commands.js");
  expect(await rerun("r1", repeat)).toBeUndefined();
  expect(againText(againCommand("r1").outcome())).toBe(
    "The run could not be started again: the live version of the task does not take this input",
  );
});

test("a run that may have been started again is not told as failed, and can be asked about again", async () => {
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf()),
    "/v2/runs": () => refusal(503),
    "/v2/receipts/lookup": () => refusal(503),
  });
  const { againCommand, rerun } = await import("../../src/run/commands.js");
  const { NotKnown } = await import("../../src/run/commands-view.js");
  void rerun("r1", repeat);
  await vi.runAllTimersAsync();
  const shown = textOf(markup(NotKnown, { what: "the run was started again", command: againCommand("r1") }));
  expect(shown).toContain("It is not known whether the run was started again.");
  expect(shown).toContain("Ask again");
});

test("a stop that may have been carried out is not told as failed", async () => {
  const lost = () => refusal(503);
  const gone = () => refusal(404);
  const proxied = () => Response.json(null);
  const rows: readonly (readonly [readonly (() => Response)[], string])[] = [
    [[gone], "refused"],
    [[lost, gone], "unknown"],
    [[proxied], "unknown"],
    [[proxied, () => Response.json({ state: "ended" })], "completed"],
  ];
  for (const [answers, state] of rows) {
    const left = [...answers];
    savedApi({
      "/v2/workspace": () => Response.json(workspaceOf()),
      "/v2/receipts/lookup": gone,
      "/v2/runs/r1/cancel": () => ((left.length > 1 ? left.shift() : left[0]) ?? lost)(),
    });
    const { stopCommand, stopRun } = await import("../../src/run/commands.js");
    void stopRun("r1");
    await vi.runAllTimersAsync();
    expect(stopCommand("r1").outcome()).toMatchObject({ state });
  }
});

test("an answer opens the run it started only while the run's page is in view", () => {
  expect(stillOn("r1", "#runs/r1")).toBe(true);
  expect(stillOn("r1", "#runs/r1/0%2F1")).toBe(true);
  expect(stillOn("r1", "#runs")).toBe(false);
  expect(stillOn("r1", "#runs/r2")).toBe(false);
  expect(stillOn("r1", "#tasks/s%2Froute")).toBe(false);
});
