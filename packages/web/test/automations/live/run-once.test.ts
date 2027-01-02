import { expect, test } from "vitest";

import { buttonTag, markup } from "../../support/markup.js";
import { headsOf, refusal } from "../../support/saved-api.js";
import { openedSettings, publishedTasks, automationOf } from "../../support/settings-api.js";

const nightly = automationOf();

/** What is told of a run of `nightly`, as it was shown, where the server has this automation by then. */
async function runBy(answer: () => Response, stored = nightly) {
  const sent: unknown[] = [];
  const start = (body: string) => {
    sent.push((JSON.parse(body) as { readonly start: unknown }).start);
    return answer();
  };
  const others = { ...publishedTasks({ report: "billing/report" }), "/v2/runs": start };
  await openedSettings({ automations: [stored] }, undefined, others);
  const { live } = await import("../../../src/saved/members.js");
  await live.refresh();
  const { runOnce } = await import("../../../src/automations/live/run-once.js");
  return { told: await runOnce(nightly), sent };
}

test.each([
  [
    "as it was shown",
    nightly,
    "Started 01234567 of billing/report by hand, with nightly’s input. The schedule is unchanged.",
  ],
  [
    "changed since",
    automationOf({ taskId: "other" }),
    "Started 01234567 of nightly by hand. Its run tells which task and input it had.",
  ],
])("an automation %s is run once by its ID, and what is told of it is true", async (_, stored, text) => {
  const result = { runId: "0123456789abcdef" };
  const answer = () => Response.json({ state: "completed", result, heads: headsOf() });
  const { told, sent } = await runBy(answer, stored);
  expect(told).toEqual({ kind: "now", text });
  expect(sent).toEqual([{ kind: "automation", automationId: "w1" }]);
});

test("a run that the server refuses is told with the reason", async () => {
  const { told } = await runBy(() => refusal(409, "automation_busy"));
  expect(told).toEqual({
    kind: "info",
    text: "nightly did not run: It is still running. Try again when its run has ended.",
  });
});

test.each([
  ["a schedule", nightly, true],
  ["a source", automationOf({ producer: { kind: "poll", taskId: "claim", everyMs: 60_000 } }), false],
])("an automation that %s starts can be run by hand: %s", async (_, automation, isOffered) => {
  const { RunOnceButton } = await import("../../../src/automations/live/run-once.js");
  expect(buttonTag(markup(RunOnceButton, { automation }), "Run once now") !== undefined).toBe(isOffered);
});
