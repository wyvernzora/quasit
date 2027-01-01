import { expect, test } from "vitest";

import { markup, textOf } from "../../support/markup.js";
import { headsOf } from "../../support/saved-api.js";
import { openedSettings, publishedTasks, workflowOf } from "../../support/settings-api.js";

const nightly = workflowOf();

async function opened(shown = nightly, answer?: () => Response) {
  const workflows = [shown, workflowOf({ workflowId: "w2" })];
  const server = await openedSettings({ workflows }, answer, publishedTasks({ report: "billing/report" }));
  return { server, ...(await import("../../../src/workflows/live/switch.js")) };
}

test.each([
  ["on", nightly, "configure"],
  ["off", workflowOf({ enabled: true }), "restrict"],
])("switching a workflow %s sends that alone", async (state, shown, intent) => {
  const { server, switchWorkflow, switchedText } = await opened(shown);
  expect(switchedText(shown, await switchWorkflow(shown))).toContain("nightly is " + state + " now.");
  const changes = [{ op: "switchWorkflow", workflowId: "w1", enabled: !shown.enabled }];
  expect(server.sent).toMatchObject([{ intent, changes }]);
});

test("before one goes live it is asked what it will do, once its tasks are read, and nothing is sent", async () => {
  const { server, useSwitch } = await opened();
  const Pressed = () => {
    const { question, toggle } = useSwitch();
    if (!question) {
      toggle(nightly);
    }
    return question;
  };
  expect(textOf(markup(Pressed, {})).trim()).toBe("");
  const { live } = await import("../../../src/saved/members.js");
  await live.refresh();
  const question = /Switch nightly on\? .* it runs on the schedule @daily, UTC, and starts billing\/report\./;
  expect(textOf(markup(Pressed, {}))).toMatch(question);
  expect(server.sent).toEqual([]);
});

test("one that does something else by then is not switched on", async () => {
  const { server, switchWorkflow, switchedText } = await opened();
  server.now = { ...server.now, heads: headsOf({ liveId: "a2" }), workflows: [workflowOf({ taskId: "other" })] };
  const settled = await switchWorkflow(nightly);
  expect(settled).toEqual({ state: "conflict" });
  expect(switchedText(nightly, settled)).toContain("was not applied");
});

test("why the server did not switch it is told", async () => {
  const rejections = [{ code: "unprepared_task", kind: "task", id: "report", workflowId: "w1" }];
  const refused = () => Response.json({ code: "rejected", rejections }, { status: 422 });
  const { switchWorkflow, switchedText } = await opened(nightly, refused);
  expect(switchedText(nightly, await switchWorkflow(nightly))).toBe("nightly was not switched. It cannot be run yet.");
});
