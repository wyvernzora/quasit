import { assert, expect, onTestFinished, test, vi } from "vitest";

import { createTask } from "../../packages/server/test/support/durable/saves.js";
import { changed, published, saved } from "../../packages/server/test/support/saved/commands.js";
import { takingItems } from "../../packages/server/test/support/saved/starting.js";
import { markup, textOf } from "../../packages/web/test/support/markup.js";

import { openedConsole } from "./opened-console.js";

/** A source that finds the cursor that it was given, and says by what version it was found. */
const sourceOf = (version: string) => `export default async ({ cursor = 0 }: any) => ({
  items: [{ found: "${version} " + cursor }], cursor: cursor + 1,
});
`;
const finding = { outputSchemaText: '{"type":"object","properties":{"items":{"type":"array"}}}' };

/** What of the console tells of the source of an automation. */
async function sourceScreens() {
  const { automationStates } = await import("../../packages/web/src/notifications/automation-states.js");
  const { problemsOf } = await import("../../packages/web/src/notifications/problems.js");
  const { route } = await import("../../packages/web/src/routes/hashes.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const { AutomationScreens } = await import("../../packages/web/src/automations/screens.js");
  for (const store of [automationStates, settings]) {
    onTestFinished(store.subscribe(() => undefined));
  }
  const problems = () => {
    const states = automationStates.snapshot().value?.automations;
    return problemsOf({ settings: settings.snapshot().value, states }, () => undefined);
  };
  return {
    ...{ problems, settings, automationStates },
    ...(await import("../../packages/web/src/automation/source-choice.js")),
    ...(await import("../../packages/web/src/automations/live/newest.js")),
    page: (href = "") => textOf(markup(AutomationScreens, { active: false, at: route(href) })),
  };
}

test(
  "the source of a polled automation is changed, and is asked again once it is chosen where it goes on",
  { timeout: 90_000 },
  async () => {
    const { via } = await openedConsole();
    const edits = [
      { ...createTask("watch", sourceOf("old")), ...finding },
      { ...createTask("handle", "export default (input: any) => input;\n"), ...takingItems },
    ];
    const { tasks } = await saved(via, edits);
    await published(via);
    const [watch, handle] = tasks;
    assert(watch && handle);
    const producer = { kind: "poll", taskId: watch.taskId, everyMs: 1_000 };
    const automation = {
      op: "setAutomation",
      name: "intake",
      enabled: true,
      taskId: handle.taskId,
      input: {},
      producer,
    };
    await changed(via, [automation]);

    const web = await sourceScreens();
    const stateNow = () => web.automationStates.snapshot().value?.automations[0];
    await vi.waitFor(() => {
      web.automationStates.refresh();
      expect(stateNow()?.source?.cursor.state).toBe("bound");
    }, 30_000);
    expect(web.problems()).toEqual([]);

    const edit = { op: "editTask", taskId: watch.taskId, source: sourceOf("new") };
    await saved(via, [edit], [{ taskId: watch.taskId, versionId: watch.versionId }]);
    await published(via);
    await vi.waitFor(() => {
      web.automationStates.refresh();
      expect(web.problems().map(({ detail }) => detail)).toEqual([expect.stringContaining("source was changed")]);
    }, 20_000);
    const href = web.problems()[0]?.open?.href;
    expect(web.page(href)).toContain("The source of intake was changed");

    const [shown] = web.settings.snapshot().value?.automations ?? [];
    const observed = stateNow()?.source?.cursor.observed;
    assert(shown && observed);
    const { automationId } = shown;
    const before = await web.newestRun({ automation: automationId });
    const { settled, reading } = await web.chooseSource(automationId, { choice: "keep", observed });
    expect(web.chosenText(shown, "keep", settled, await reading)).toBe(
      "The source of intake goes on where it was with its next poll.",
    );
    await vi.waitFor(() => {
      expect(web.problems()).toEqual([]);
    }, 10_000);
    expect(web.page(href)).not.toContain("was changed");
    await vi.waitFor(async () => {
      expect((await web.newestRun({ automation: automationId }))?.startedAt).toBeGreaterThan(
        before?.startedAt ?? Infinity,
      );
    }, 20_000);
  },
);
