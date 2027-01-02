import { expect, test } from "vitest";

import { markup, textOf } from "../../support/markup.js";
import { headsOf } from "../../support/saved-api.js";
import { openedSettings, publishedTasks, automationOf } from "../../support/settings-api.js";

const nightly = automationOf();

async function opened(shown = nightly, answer?: () => Response) {
  const automations = [shown, automationOf({ automationId: "w2" })];
  const server = await openedSettings({ automations }, answer, publishedTasks({ report: "billing/report" }));
  return { server, ...(await import("../../../src/automations/live/switch.js")) };
}

test.each([
  ["on", nightly, "configure"],
  ["off", automationOf({ enabled: true }), "restrict"],
])("switching an automation %s sends that alone", async (state, shown, intent) => {
  const { server, switchAutomation, switchedText } = await opened(shown);
  expect(switchedText(shown, await switchAutomation(shown))).toContain("nightly is " + state + " now.");
  const changes = [{ op: "switchAutomation", automationId: "w1", enabled: !shown.enabled }];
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
  const { server, switchAutomation, switchedText } = await opened();
  server.now = { ...server.now, heads: headsOf({ liveId: "a2" }), automations: [automationOf({ taskId: "other" })] };
  const settled = await switchAutomation(nightly);
  expect(settled).toEqual({ state: "conflict" });
  expect(switchedText(nightly, settled)).toContain("was not applied");
});

test("why the server did not switch it is told", async () => {
  const rejections = [{ code: "unprepared_task", kind: "task", id: "report", automationId: "w1" }];
  const refused = () => Response.json({ code: "rejected", rejections }, { status: 422 });
  const { switchAutomation, switchedText } = await opened(nightly, refused);
  expect(switchedText(nightly, await switchAutomation(nightly))).toBe(
    "nightly was not switched. It cannot be run yet.",
  );
});
