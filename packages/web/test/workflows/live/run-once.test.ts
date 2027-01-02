import { expect, test } from "vitest";

import { buttonTag, markup } from "../../support/markup.js";
import { headsOf, refusal } from "../../support/saved-api.js";
import { openedSettings, publishedTasks, workflowOf } from "../../support/settings-api.js";

const nightly = workflowOf();

/** What is told of a run of `nightly`, as it was shown, where the server has this workflow by then. */
async function runBy(answer: () => Response, stored = nightly) {
  const sent: unknown[] = [];
  const start = (body: string) => {
    sent.push((JSON.parse(body) as { readonly start: unknown }).start);
    return answer();
  };
  const others = { ...publishedTasks({ report: "billing/report" }), "/v2/runs": start };
  await openedSettings({ workflows: [stored] }, undefined, others);
  const { live } = await import("../../../src/saved/members.js");
  await live.refresh();
  const { runOnce } = await import("../../../src/workflows/live/run-once.js");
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
    workflowOf({ taskId: "other" }),
    "Started 01234567 of nightly by hand. Its run tells which task and input it had.",
  ],
])("a workflow %s is run once by its ID, and what is told of it is true", async (_, stored, text) => {
  const result = { runId: "0123456789abcdef" };
  const answer = () => Response.json({ state: "completed", result, heads: headsOf() });
  const { told, sent } = await runBy(answer, stored);
  expect(told).toEqual({ kind: "now", text });
  expect(sent).toEqual([{ kind: "workflow", workflowId: "w1" }]);
});

test("a run that the server refuses is told with the reason", async () => {
  const { told } = await runBy(() => refusal(409, "workflow_busy"));
  expect(told).toEqual({
    kind: "info",
    text: "nightly did not run: It is still running. Try again when its run has ended.",
  });
});

test.each([
  ["a schedule", nightly, true],
  ["a source", workflowOf({ producer: { kind: "poll", taskId: "claim", everyMs: 60_000 } }), false],
])("a workflow that %s starts can be run by hand: %s", async (_, workflow, isOffered) => {
  const { RunOnceButton } = await import("../../../src/workflows/live/run-once.js");
  expect(buttonTag(markup(RunOnceButton, { workflow }), "Run once now") !== undefined).toBe(isOffered);
});
