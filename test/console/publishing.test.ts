import { expect, test, vi } from "vitest";

// Imported first, since the editor's library looks at `document` as it loads, of which `openedConsole` has a part.
import { withoutEditor } from "../../packages/web/test/support/comparison.js";
import { buttonTag, markup, textOf } from "../../packages/web/test/support/markup.js";
import { changed, published, saved } from "../../packages/server/test/support/saved/commands.js";

import { openedConsole } from "./opened-console.js";

vi.mock("../../packages/web/src/review/changes/shown-comparison.js", async () =>
  withoutEditor(await import("../../packages/web/src/review/changes/comparison.js")),
);

const connection = { op: "setConnection", name: "mail", driver: "mcp", address: "http://127.0.0.1:9/", auth: null };
const schema = '{"type":"object"}';
const sourceOf = (end: string) => `export default () => ({ ${end}: true });\n`;
/** Its tool is of a server that does not answer, so its author writes down what that takes. */
const routeOver = (connectionId: string) => ({
  ...{ op: "createTask" as const, taskId: crypto.randomUUID(), name: "route", source: sourceOf("first") },
  ...{ description: "Routes", inputSchemaText: schema, outputSchemaText: schema },
  tools: [
    {
      ...{ alias: "send", target: { kind: "connection" as const, id: connectionId, tool: "send" } },
      expected: { input: { type: "object" }, output: { type: "object" } },
    },
  ],
});

/** The console's modules, and its stores followed as the page does. */
async function page() {
  const { saveEdits } = await import("../../packages/web/src/saved/command.js");
  const { draft, live } = await import("../../packages/web/src/saved/members.js");
  const { setPending } = await import("../../packages/web/src/saved/pending.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const { workspace } = await import("../../packages/web/src/saved/workspace.js");
  const { liveVersion } = await import("../../packages/web/src/version/live-version.js");
  const { VersionMenu } = await import("../../packages/web/src/version/menu.js");
  const { DraftReview } = await import("../../packages/web/src/review/view.js");
  const { accept } = await import("../../packages/web/src/review/opened/accept.js");
  const { publish } = await import("../../packages/web/src/review/flight/publish.js");
  const { showReview } = await import("../../packages/web/src/review/opened/follow.js");
  const { openReviewNow } = await import("../../packages/web/src/review/opened/store.js");
  const stops = [draft, live, settings, liveVersion, workspace].map(store => store.subscribe(() => undefined));
  return {
    ...{ accept, draft, openReviewNow, publish, saveEdits, setPending, showReview, workspace },
    header: () => textOf(markup(VersionMenu, {})),
    review: () => markup(DraftReview, {}),
    close: () => {
      for (const stop of stops) {
        stop();
      }
    },
  };
}

const waitFor = (check: () => void) => vi.waitFor(check, 20_000);

test("what was typed is reviewed, accepted and published, and a later save keeps the next review from it", async () => {
  vi.stubGlobal("location", { hash: "#draft" });
  const { via } = await openedConsole();
  const { result } = await changed(via, [{ ...connection, tools: "all" }]);
  const route = routeOver(result.created[0] ?? "");
  const { accept, draft, header, openReviewNow, publish, saveEdits, setPending, showReview, review, workspace, close } =
    await page();
  await waitFor(() => {
    expect(header()).toContain("Published Nothing published yet");
  });

  const isSaved = setPending("route", async () => {
    await saveEdits("route", { versions: [], edits: [route] });
    isSaved();
  });
  await showReview(null);
  expect(textOf(review())).toContain("On top of Published · 1 changed task: route");
  expect(textOf(review())).toContain("mail/send in route, as send.");
  expect(buttonTag(review(), "Publish")).toContain('disabled=""');
  await accept(openReviewNow()?.examined?.view.required[0]?.itemId ?? "");
  expect(buttonTag(review(), "Publish")).not.toContain('disabled=""');
  await waitFor(() => {
    expect(header()).toContain("Draft 1 changed task");
  });

  const say = vi.fn<(text: string) => void>();
  const shown = { message: "Routes", tasks: 1, automations: [], say };
  await publish(shown);
  expect(say).toHaveBeenCalledWith("Published version 1: 1 task. It is the live version now.", "draft");
  expect(textOf(review())).toContain("Nothing to publish");
  await waitFor(() => {
    expect(header()).toMatch(/Published Version 1, \d+ \w+, \d\d:\d\d/);
  });

  const edit = async (source: string) => {
    await waitFor(() => {
      expect(draft.snapshot().value?.snapshotId).toBe(workspace.snapshot().value?.heads.draftId);
    });
    for (const { taskId, versionId } of draft.snapshot().value?.tasks.values() ?? []) {
      const settled = await saveEdits("route", {
        edits: [{ op: "editTask", taskId, source }],
        versions: [{ taskId, versionId }],
      });
      expect(settled?.state).toBe("completed");
    }
  };
  await edit(sourceOf("second"));
  await showReview(null);
  await accept(openReviewNow()?.examined?.view.required[0]?.itemId ?? "");
  expect(textOf(review())).toContain("route Code");
  const changedLine = `Code -${sourceOf("first")}+${sourceOf("second")}`.trimEnd();
  await waitFor(() => {
    expect(textOf(review())).toContain(changedLine);
  });
  await edit(sourceOf("third"));
  await publish(shown);
  expect(textOf(review())).toContain(changedLine);
  expect(textOf(review())).toContain(
    "Publish refused Something that this review rests on was saved again since it was opened. Review again",
  );
  expect(workspace.snapshot().value?.heads.codeSeq).toBe("1");
  close();
}, 120_000);

test("a stored case with a fault is removed in the review, and the draft can be published then", async () => {
  vi.stubGlobal("location", { hash: "#draft" });
  const { via } = await openedConsole();
  const task = { ...routeOver(""), tools: [] };
  const { taskId } = task;
  const [created = expect.fail("No task")] = (await saved(via, [task])).tasks;
  await published(via);
  const { draft, header, openReviewNow, publish, review, showReview, close } = await page();
  const { brokenCases, removeCases } = await import("../../packages/web/src/review/broken-cases/remove.js");
  const { reviewAnew } = await import("../../packages/web/src/review/opened/follow.js");
  const say = vi.fn<(text: string) => void>();
  const shown = { message: "Cases", tasks: 1, automations: [], say };
  const caseNames = () => draft.snapshot().value?.cases.map(({ name }) => name);

  await saved(via, [{ op: "createCase", taskId, name: "fine", inputText: "{}" }], [created]);
  await showReview(null);
  await waitFor(() => {
    expect(header()).toContain("Draft 1 changed task");
  });
  expect(textOf(review())).toContain("route 1 case");
  await publish(shown);
  expect(say).toHaveBeenLastCalledWith("Published version 2: 1 task. It is the live version now.", "draft");

  await saved(
    via,
    [
      { op: "editTask", taskId, description: "Routes all" },
      { op: "createCase", taskId, name: "broken", inputText: "[]" },
    ],
    [created],
  );
  await reviewAnew();
  await waitFor(() => {
    expect(caseNames()).toContain("broken");
  });
  const button = () => buttonTag(review(), "Remove these saved test cases…");
  const broken = () => brokenCases(openReviewNow() ?? expect.fail("No review is open"), draft.snapshot().value);
  expect(textOf(review())).toContain("Error: case broken of route, input This JSON is not an object");
  expect(buttonTag(review(), "Publish")).toContain('disabled=""');
  expect(button()).toBeDefined();
  const seen = broken();
  expect(seen.map(({ name }) => name)).toEqual(["broken"]);

  // The server would take the removal, as neither the case nor its task is another one.
  await saved(via, [{ ...routeOver(""), name: "other", tools: [] }]);
  expect(await removeCases(seen)).toBe(
    "Something was changed meanwhile or could not be read, so nothing was removed. Review the draft again.",
  );
  await waitFor(() => {
    expect(button()).toBeUndefined();
  });
  expect(caseNames()).toContain("broken");

  await reviewAnew();
  await waitFor(() => {
    expect(button()).toBeDefined();
  });
  expect(await removeCases(broken())).toBeUndefined();
  await waitFor(() => {
    expect(buttonTag(review(), "Publish")).not.toContain('disabled=""');
  });
  expect(textOf(review())).toContain("Check passed");
  await publish(shown);
  expect(say).toHaveBeenLastCalledWith("Published version 3: 1 task. It is the live version now.", "draft");
  await waitFor(() => {
    expect(caseNames()).toEqual(["fine"]);
  });
  close();
}, 120_000);
