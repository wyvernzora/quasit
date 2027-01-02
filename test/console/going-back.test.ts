import { expect, onTestFinished, test, vi } from "vitest";

import { taskIdOf } from "../../packages/server/test/support/saved/by-name.js";
import { changed, published, saved, started } from "../../packages/server/test/support/saved/commands.js";
import { takingItems } from "../../packages/server/test/support/saved/starting.js";
// Imported before the console's modules, since the editor's library looks at `document` as it loads.
import { withoutEditor } from "../../packages/web/test/support/comparison.js";
import { buttonTag, markup, textOf } from "../../packages/web/test/support/markup.js";

import { openedConsole } from "./opened-console.js";

vi.mock("../../packages/web/src/review/changes/shown-comparison.js", async () =>
  withoutEditor(await import("../../packages/web/src/review/changes/comparison.js")),
);

const schema = '{"type":"object"}';
const sourceOf = (word: string) => `export default () => ({ ${word}: true });\n`;
const created = (name: string, word: string) => ({
  ...{ op: "createTask", name, source: sourceOf(word), description: name },
  ...{ inputSchemaText: schema, outputSchemaText: schema },
});
const off = 'disabled=""';

/** The console's modules, and its stores followed as the page does. */
async function page() {
  const { draft, live } = await import("../../packages/web/src/saved/members.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const { refreshWorkspace, workspace } = await import("../../packages/web/src/saved/workspace.js");
  const { readHistory } = await import("../../packages/web/src/saved/history.js");
  const { readRun } = await import("../../packages/web/src/run/read.js");
  const { GoBack } = await import("../../packages/web/src/task/history/go-back.js");
  const { readEarlier } = await import("../../packages/web/src/review/back/earlier.js");
  const { GoBackReview } = await import("../../packages/web/src/review/back/view.js");
  const { DraftReview } = await import("../../packages/web/src/review/view.js");
  const { publish } = await import("../../packages/web/src/review/flight/publish.js");
  const { reviewAnew, showReview } = await import("../../packages/web/src/review/opened/follow.js");
  for (const store of [draft, live, settings, workspace]) {
    onTestFinished(store.subscribe(() => undefined));
  }
  return {
    ...{ draft, publish, readEarlier, readHistory, readRun, refreshWorkspace, reviewAnew, showReview },
    historyButton: (change: Parameters<typeof GoBack>[0]["change"]) =>
      markup(GoBack, { taskId: taskIdOf("route"), change }),
    draftReview: () => textOf(markup(DraftReview, {})),
    goBackReview: (activationId: string) => markup(GoBackReview, { activationId, taskId: taskIdOf("route") }),
  };
}

const waitFor = (check: () => unknown) => vi.waitFor(check, 20_000);

test("an earlier state is live again with all its tasks, and the draft has what it had", async () => {
  vi.stubGlobal("location", { hash: "#go-back" });
  const { via } = await openedConsole();
  const first = await saved(via, [created("route", "first"), created("triage", "first")]);
  await published(via);
  const second = await saved(
    via,
    [
      { op: "editTask", taskName: "route", source: sourceOf("second") },
      { op: "editTask", taskName: "triage", source: sourceOf("second") },
      { ...created("sort", "first"), ...takingItems },
    ],
    first.tasks,
  );
  await published(via);
  const nightly = { op: "setAutomation", name: "nightly", enabled: true, taskId: taskIdOf("sort"), input: {} };
  const { result } = await changed(via, [{ ...nightly, producer: { kind: "schedule", cron: "@yearly" } }]);
  const edited = second.tasks.filter(task => task.taskId === taskIdOf("route"));
  await saved(via, [{ op: "editTask", taskName: "route", source: sourceOf("third") }], edited);

  const web = await page();
  await web.refreshWorkspace();
  const { changes } = await web.readHistory(taskIdOf("route"));
  const [newest = expect.fail("No change"), earlier = expect.fail("No earlier change")] = changes;
  const { activationId } = earlier;
  expect(web.historyButton(newest)).toBe("");
  expect(web.historyButton(earlier)).toContain(`href="#go-back/${activationId}?task=${taskIdOf("route")}"`);
  expect(await web.readEarlier(activationId)).toMatchObject({ version: "1" });

  const html = () => web.goBackReview(activationId);
  const text = () => textOf(html());
  await web.showReview(null);
  await web.showReview(activationId);
  await waitFor(() => {
    expect(text()).toContain("This also takes back sort and triage. It changes what runs now.");
  });
  expect(text()).toContain("To change only route, take its version into the draft instead.");
  expect(text()).toContain("nightly could not start any more");
  expect(buttonTag(html(), "Go back")).toContain(off);

  await changed(via, [{ op: "removeAutomation", automationId: result.created[0] }], "restrict");
  await web.reviewAnew();
  expect(buttonTag(html(), "Go back")).not.toContain(off);
  await waitFor(() => {
    expect(text()).toContain(`Code -${sourceOf("second")}+${sourceOf("first")}`.trimEnd());
  });

  const say = vi.fn<(said: string) => void>();
  await web.publish({ earlier: "version 1", message: "Go back to version 1", tasks: 3, automations: [], say });
  expect(say).toHaveBeenCalledWith(
    "Went back to version 1 as version 3: 3 tasks. It is the live version now.",
    "draft",
  );
  expect(text()).toContain("Went back to");
  const runId = await started(via, { kind: "task", taskId: taskIdOf("route"), input: {} });
  await waitFor(async () => {
    expect(JSON.stringify(await web.readRun(runId))).toContain('"output":{"first":true}');
  });

  await web.showReview(null);
  await waitFor(() => {
    expect(web.draftReview()).toContain("3 changed tasks: route, sort, triage");
  });
  expect(web.draftReview()).not.toContain("This review is over");
  await waitFor(() => {
    expect(web.draft.snapshot().value?.tasks.get(taskIdOf("route"))?.source).toBe(sourceOf("third"));
  });
}, 120_000);
