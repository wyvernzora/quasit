import { expect, onTestFinished, test, vi } from "vitest";

import { connectionOf, openedSettings } from "../support/settings-api.js";
import { savedTask } from "../support/saved-draft.js";
import { headsOf } from "../support/saved-api.js";
import { calledAs, toldRun } from "../support/told-runs.js";

const target = { kind: "connection", id: "mail", tool: "send" } as const;
const sending = savedTask({
  tools: [
    { alias: "send", target },
    { alias: "other", target: { ...target, id: "other" } },
  ],
});
const answers = {
  "/v2/workspace/read": () =>
    Response.json({
      ...{ heads: headsOf(), snapshotId: "d1", tasks: [sending], cases: [] },
      list: { tasks: [sending], cases: [] },
    }),
};

test.each([
  ["another", "other"],
  ["the name that it had", "mail"],
])("a case keeps what answered by its ID, whatever has the name since: %s", async (_, name) => {
  const connections = [connectionOf({ name: "post" }), connectionOf({ connectionId: "other", name })];
  const server = await openedSettings({ connections }, undefined, answers);
  const { draft } = await import("../../src/saved/members.js");
  onTestFinished(draft.subscribe(() => undefined));
  await vi.waitFor(() => {
    expect(draft.snapshot().value).toBeDefined();
  });
  const { createCase } = await import("../../src/cases/edits.js");
  const { madeCase } = await import("../../src/cases/made.js");
  const shown = { input: {}, output: {} };
  const children = [calledAs("0/1", { ...shown, name: "mail/send", driver: "connection", target })];
  const made = madeCase(toldRun({}, { tree: { calls: [calledAs("0", { ...shown, children })] } }), []);
  const ended = "fault" in made ? made.fault : await createCase("t1", "sent", made);
  expect([ended, server.saves[0]?.edits]).toMatchObject(["saved", [{ fixtures: [{ target }] }]]);
});
