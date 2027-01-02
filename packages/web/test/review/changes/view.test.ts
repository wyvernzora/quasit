import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { ReviewView, SavedTarget } from "@quasit/api/internal";

import { withoutEditor } from "../../support/comparison.js";
import { markup, textOf } from "../../support/markup.js";
import { reviewServer, viewOf } from "../../support/review-server.js";
import { refusal } from "../../support/saved-api.js";
import { savedTask } from "../../support/saved-draft.js";

vi.mock("../../../src/review/changes/shown-comparison.js", async () =>
  withoutEditor(await import("../../../src/review/changes/comparison.js")),
);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Changed = ReviewView["changes"]["tasks"][number];

const changedTask = (given: Partial<Changed> = {}): Changed => ({
  ...{ taskId: "t1", before: "t1-1", after: "t1-2", fields: ["source"], ...given },
});
const viewWith = (...tasks: Changed[]) => viewOf({ changes: { ...viewOf().changes, tasks, names: [] } });

async function page() {
  const { DraftReview } = await import("../../../src/review/view.js");
  const { followHeads, look, reviewDraft } = await import("../../../src/review/opened/follow.js");
  const { draft, live } = await import("../../../src/saved/members.js");
  const { refreshWorkspace } = await import("../../../src/saved/workspace.js");
  const ended = async (work: Promise<unknown> | undefined) => {
    await vi.runAllTimersAsync();
    await work;
  };
  const html = () => markup(DraftReview, {});
  return {
    ...{ ended, html, text: () => textOf(html()) },
    look: () => ended(look()),
    review: () => ended(reviewDraft()),
    /** As the page does when it hears of another draft. */
    follow: async () => {
      await refreshWorkspace();
      await Promise.all([draft.refresh(), live.refresh()]);
      await ended(followHeads());
    },
  };
}

test("compares the versions that the review names, also once the draft and what is live have others", async () => {
  const server = reviewServer({ view: viewWith(changedTask()) });
  server.live = [savedTask({ versionId: "t1-1", source: "was" })];
  server.tasks = [savedTask({ versionId: "t1-2", source: "is" })];
  const { follow, look, review, text } = await page();
  await review();
  expect(text()).toContain("Code -was\n+is");
  server.live = [savedTask({ versionId: "t1-0", source: "other" })];
  server.tasks = [savedTask({ versionId: "t1-3", source: "newer" })];
  server.draftId = "d2";
  await follow();
  await look();
  expect(text()).toContain("The draft has newer changes");
  expect(text()).toContain("Code -was\n+is");
});

test("compares nothing with another version than the one that the review names", async () => {
  const server = reviewServer({ view: viewWith(changedTask()) });
  server.live = [savedTask({ versionId: "t1-1", source: "was" })];
  server.tasks = [savedTask({ versionId: "t1-3", source: "newer" })];
  const { review, text } = await page();
  await review();
  expect(text()).toContain("A version that this review is of could not be read any more");
  expect(text()).not.toContain("newer");
});

test("says that the versions could not be read, and reads them with the next look", async () => {
  const server = reviewServer({ view: viewWith(changedTask()) });
  server.live = [savedTask({ versionId: "t1-1", source: "was" })];
  server.tasks = [savedTask({ versionId: "t1-2", source: "is" })];
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", (path: string, init: RequestInit) =>
    path === "/v2/workspace/read" ? Promise.resolve(refusal(500)) : fetch(path, init),
  );
  const { look, review, text } = await page();
  await review();
  expect(text()).toContain("The changes could not be read: The server failed. Its log says why. Try again");
  vi.stubGlobal("fetch", fetch);
  await look();
  expect(text()).toContain("Code -was\n+is");
});

test("shows each kind of field, a tool with what it calls also where its name stays, and names a field it does not know", async () => {
  const { TaskChanges } = await import("../../../src/review/changes/task-changes.js");
  const texts = { description: "D", options: "O", limitsText: "L", inputSchemaText: "I", outputSchemaText: "P" };
  const granted = (target: SavedTarget) => [{ alias: "send", target }];
  const shown = markup(TaskChanges, {
    before: savedTask({ tools: granted({ kind: "task", id: "t9" }) }),
    after: savedTask({ ...texts, source: "S", tools: granted({ kind: "connection", id: "c9", tool: "send" }) }),
    fields: ["source", ...Object.keys(texts), "tools", "driver"],
    nameOf: () => "mail/send",
  });
  for (const line of ["Code -A\n+S", "Description -Routes\n+D", "Options -{}\n+O", "Limits -{}\n+L"]) {
    expect(textOf(shown)).toContain(line);
  }
  for (const line of ["Input schema -{}\n+I", "Output schema -{}\n+P", '- "kind": "task"', '+ "kind": "connection"']) {
    expect(textOf(shown)).toContain(line);
  }
  expect(textOf(shown)).toContain("Changed too: driver");
});

test("shows a new task whole, and a removed one once it is opened", async () => {
  const added = changedTask({ before: null, fields: [] });
  const removed = changedTask({ taskId: "t2", before: "t2-1", after: null, fields: [] });
  const server = reviewServer({ view: viewWith(added, removed) });
  server.live = [savedTask({ taskId: "t2", source: "gone", name: "sort" })];
  server.tasks = [savedTask({ versionId: "t1-2", source: "one\ntwo" })];
  const { review, text } = await page();
  await review();
  expect(text()).toMatch(/t1 New Code 1 one 2 two Description 1 Routes/);
  expect(text()).toContain("t2 Removed Called by");
  expect(text()).not.toContain("gone");
});

test.each([
  [3, 3],
  [4, 1],
])("of %i changed tasks %i are open at first", async (count, opened) => {
  const ids = Array.from({ length: count }, (_, index) => "t" + String(index));
  const changes = ids.map(taskId => changedTask({ taskId, before: taskId + "-1", after: taskId + "-2" }));
  const server = reviewServer({ view: viewWith(...changes) });
  server.live = ids.map(taskId => savedTask({ taskId }));
  server.tasks = ids.map(taskId => savedTask({ taskId, versionId: taskId + "-2", source: "B" }));
  const { html, review } = await page();
  await review();
  expect(html().match(/<details/g)).toHaveLength(count);
  expect(html().match(/<pre/g)).toHaveLength(opened);
});
