import { expect, test, vi } from "vitest";

import { buttonTag, markup, textOf } from "../../packages/web/test/support/markup.js";
import { changed } from "../../packages/server/test/support/saved/commands.js";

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
