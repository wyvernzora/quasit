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

/** What of the console tells of the source of a workflow. */
async function sourceScreens() {
  const { workflowStates } = await import("../../packages/web/src/notifications/workflow-states.js");
  const { problemsOf } = await import("../../packages/web/src/notifications/problems.js");
  const { route } = await import("../../packages/web/src/routes/hashes.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const { WorkflowScreens } = await import("../../packages/web/src/workflows/screens.js");
  for (const store of [workflowStates, settings]) {
    onTestFinished(store.subscribe(() => undefined));
  }
  const problems = () => {
    const states = workflowStates.snapshot().value?.workflows;
    return problemsOf({ settings: settings.snapshot().value, states }, () => undefined);
  };
  return {
    ...{ problems, settings, workflowStates },
    ...(await import("../../packages/web/src/workflow/source-choice.js")),
    ...(await import("../../packages/web/src/workflows/live/newest.js")),
    page: (href = "") => textOf(markup(WorkflowScreens, { active: false, at: route(href) })),
  };
}

test(
  "the source of a polled workflow is changed, and is asked again once it is chosen where it goes on",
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
    const workflow = { op: "setWorkflow", name: "intake", enabled: true, taskId: handle.taskId, input: {}, producer };
    await changed(via, [workflow]);

    const web = await sourceScreens();
    const stateNow = () => web.workflowStates.snapshot().value?.workflows[0];
    await vi.waitFor(() => {
      web.workflowStates.refresh();
      expect(stateNow()?.source?.cursor.state).toBe("bound");
    }, 30_000);
    expect(web.problems()).toEqual([]);

    const edit = { op: "editTask", taskId: watch.taskId, source: sourceOf("new") };
    await saved(via, [edit], [{ taskId: watch.taskId, versionId: watch.versionId }]);
    await published(via);
    await vi.waitFor(() => {
      web.workflowStates.refresh();
      expect(web.problems().map(({ detail }) => detail)).toEqual([expect.stringContaining("source was changed")]);
    }, 20_000);
    const href = web.problems()[0]?.open?.href;
    expect(web.page(href)).toContain("The source of intake was changed");

    const [shown] = web.settings.snapshot().value?.workflows ?? [];
    const observed = stateNow()?.source?.cursor.observed;
    assert(shown && observed);
    const { workflowId } = shown;
    const before = await web.newestRun({ workflow: workflowId });
    const { settled, reading } = await web.chooseSource(workflowId, { choice: "keep", observed });
    expect(web.chosenText(shown, "keep", settled, await reading)).toBe(
      "The source of intake goes on where it was with its next poll.",
    );
    await vi.waitFor(() => {
      expect(web.problems()).toEqual([]);
    }, 10_000);
    expect(web.page(href)).not.toContain("was changed");
    await vi.waitFor(async () => {
      expect((await web.newestRun({ workflow: workflowId }))?.startedAt).toBeGreaterThan(before?.startedAt ?? Infinity);
    }, 20_000);
  },
);
