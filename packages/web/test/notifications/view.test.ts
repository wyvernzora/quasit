import { expect, onTestFinished, test, vi } from "vitest";

import { markup, textOf } from "../support/markup.js";
import { refusal } from "../support/saved-api.js";
import { openedSettings, publishedTasks } from "../support/settings-api.js";

test("a read that failed is told with a way to try again, and does not read as nothing to attend to", async () => {
  const server = { isBack: false };
  const published = publishedTasks({})["/v2/workspace/read"];
  const none = () => Response.json({ runs: [] });
  vi.stubGlobal("localStorage", { getItem: () => null });
  await openedSettings({}, undefined, {
    "/v2/runs?status=failed&test=false&limit=100": none,
    "/v2/runs?status=interrupted&test=false&limit=100": none,
    "/v2/notices": () => Response.json({ notices: [] }),
    "/v2/automations/state": () =>
      server.isBack ? Response.json({ activationId: "a1", automations: [] }) : refusal(503),
    "/v2/workspace/read": body => (server.isBack ? published?.(body) : undefined) ?? refusal(503),
  });
  const { endedRuns, notices } = await import("../../src/notifications/use-attention.js");
  const { automationStates } = await import("../../src/notifications/automation-states.js");
  const { NotificationsView } = await import("../../src/notifications/view.js");
  const { live } = await import("../../src/saved/members.js");
  for (const store of [endedRuns, live, notices, automationStates]) {
    onTestFinished(store.subscribe(() => undefined));
  }
  const shows = (text: string) =>
    vi.waitFor(() => {
      const shown = textOf(markup(NotificationsView, { show: "all" }));
      expect(shown).toContain(text);
      return shown;
    });
  const failed = await shows("The state of the automations could not be read:");
  expect(failed).toContain("The tasks could not be read:");
  expect(failed).toContain("Try again");
  expect(failed).not.toMatch(/No run has failed today|All clear/);

  server.isBack = true;
  await live.refresh();
  automationStates.refresh();
  await shows("All clear No run has failed today, and no problem is known.");
});
