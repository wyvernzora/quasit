import { expect, test, vi } from "vitest";

import { listSavedRuns } from "../../packages/api/dist/internal.js";
import { buttonTag, markup, textOf } from "../../packages/web/test/support/markup.js";
import { changed, published, saved } from "../../packages/server/test/support/saved/commands.js";

import { openedConsole } from "./opened-console.js";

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
  await showReview();
  expect(textOf(review())).toContain("On top of Published · 1 changed task: route");
  expect(textOf(review())).toContain("mail/send in route, as send.");
  expect(buttonTag(review(), "Publish")).toContain('disabled=""');
  await accept(openReviewNow()?.examined?.view.required[0]?.itemId ?? "");
  expect(buttonTag(review(), "Publish")).not.toContain('disabled=""');
  await waitFor(() => {
    expect(header()).toContain("Draft 1 changed task");
  });

  const say = vi.fn<(text: string) => void>();
  const shown = { message: "Routes", tasks: 1, workflows: [], say };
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
  await showReview();
  await accept(openReviewNow()?.examined?.view.required[0]?.itemId ?? "");
  expect(textOf(review())).toContain("route Code");
  await edit(sourceOf("third"));
  await publish(shown);
  expect(textOf(review())).toContain(
    "Publish refused Something that this review rests on was saved again since it was opened. Review again",
  );
  expect(workspace.snapshot().value?.heads.codeSeq).toBe("1");
  close();
}, 120_000);

interface Seen {
  readonly taskId: string;
  readonly versionId: string;
}

/** A published task that gives `first`, with a case that expects this and one that expects `second`, and another task. */
async function openedCases() {
  const { via } = await openedConsole();
  const created = ["route", "digest"].map(name => ({ ...routeOver(""), tools: [], name }));
  const { tasks } = await saved(via, created);
  const [task, other] = created.map(({ taskId }) => {
    const { versionId } = tasks.find(each => each.taskId === taskId) ?? expect.fail("No task " + taskId);
    return { taskId, versionId };
  }) as [Seen, Seen];
  const caseOf = ({ taskId }: Seen, name: string, end: string) => ({
    ...{ op: "createCase", taskId, name, inputText: "{}", expectedOutputText: `{"${end}":true}` },
  });
  const cases = [caseOf(task, "early", "first"), caseOf(task, "late", "second"), caseOf(other, "aside", "first")];
  await saved(via, cases, [task, other]);
  await published(via);
  return { via, taskId: task.taskId };
}

test("the cases of a changed task are run in its review, which can be published though one fails", async () => {
  vi.stubGlobal("location", { hash: "#draft" });
  const { via, taskId } = await openedCases();
  const { draft, publish, review, showReview, close } = await page();
  const { runCases } = await import("../../packages/web/src/cases/tests.js");
  const { runReviewed } = await import("../../packages/web/src/review/cases/run.js");
  const { reviewDraft } = await import("../../packages/web/src/review/opened/follow.js");
  const draftNow = () => draft.snapshot().value ?? expect.fail("The draft is not read");
  const cases = () => draftNow().cases.filter(one => one.taskId === taskId);
  const shown = () => textOf(review()).replace(/^.* Cases /, "");
  const save = async (source: string) => {
    const versionId = draftNow().tasks.get(taskId)?.versionId;
    await saved(via, [{ op: "editTask", taskId, source }], [{ taskId, versionId }]);
  };
  const edit = async (source: string) => {
    await save(source);
    await waitFor(() => {
      expect(draftNow().tasks.get(taskId)?.source).toBe(source);
    });
  };
  const runIds = async () => (await listSavedRuns({}, { via })).runs.map(({ runId }) => runId);
  await waitFor(() => {
    expect(cases()).toHaveLength(2);
  });
  const say = vi.fn<(text: string) => void>();
  const fromTab = runCases(taskId, cases());
  await runReviewed(cases(), draftNow(), say);
  const isBusy = "Nothing was started, since cases of its task are being run already.";
  expect(say).toHaveBeenLastCalledWith("0 of 2 cases passed. 2 were not run: " + isBusy, "info");
  await fromTab;
  const unlike = /^early in route Not run as it is now Another version passed\. .* late in route Not run as it is now /;

  await edit(sourceOf("second"));
  await showReview();
  expect(shown()).toMatch(unlike);
  const candidate = draftNow();
  await runReviewed(cases(), candidate, say);
  expect(say).toHaveBeenLastCalledWith("1 of 2 cases passed.", "info");
  const results = /^early in route Failed Got second: true .* late in route Passed /;
  expect(shown()).toMatch(results);
  expect(textOf(review())).toContain("Some cases fail on this draft.");

  const ran = await runIds();
  const asked = cases();
  await save("// As it was\n" + sourceOf("first"));
  await runReviewed(asked, candidate, say);
  expect(await runIds()).toEqual(ran);
  const isOther = "Nothing was started, since the draft is another one by now.";
  expect(say).toHaveBeenLastCalledWith("0 of 2 cases passed. 2 were not run: " + isOther, "info");
  await waitFor(() => {
    expect(shown()).toContain("The draft is another one by now, so no cases are run for this review.");
  });
  expect(shown()).toMatch(results);
  expect(textOf(review())).toContain("Some cases fail on this draft.");
  await runCases(taskId, cases());
  expect(shown()).toMatch(unlike);

  await reviewDraft();
  expect(shown()).toMatch(/^early in route Passed .* late in route Failed Got first: true /);
  expect(buttonTag(review(), "Publish")).not.toContain('disabled=""');
  await publish({ message: "Routes", tasks: 1, workflows: [], say });
  expect(say).toHaveBeenLastCalledWith("Published version 2: 1 task. It is the live version now.", "draft");
  close();
}, 120_000);
