import { expect, onTestFinished, test, vi } from "vitest";

import { saved as savedBy } from "../../packages/server/test/support/saved/commands.js";
import { markup, textOf } from "../../packages/web/test/support/markup.js";
import type { saveEdits } from "../../packages/web/src/saved/command.js";

import { openedConsole } from "./opened-console.js";

test("a task is saved, the draft moves and its check ends, and nothing is published", { timeout: 60_000 }, async () => {
  await openedConsole();
  const { saveEdits } = await import("../../packages/web/src/saved/command.js");
  const { draft, live } = await import("../../packages/web/src/saved/members.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const { workspace } = await import("../../packages/web/src/saved/workspace.js");
  const stops = [draft, live, settings].map(store => store.subscribe(() => undefined));
  await vi.waitFor(() => {
    expect([draft, live].map(({ snapshot }) => snapshot().value?.tasks.size)).toEqual([0, 0]);
    expect(settings.snapshot().value?.connections).toEqual([]);
  }, 10_000);
  const before = workspace.snapshot().value?.heads;

  const source = "export default () => ({ done: true });\n";
  const schema = '{"type":"object"}';
  const contract = { description: "Ends", inputSchemaText: schema, outputSchemaText: schema };
  const edits = [{ op: "createTask" as const, name: "plain", source, ...contract }];
  const saved = await saveEdits("create", { edits, versions: [], reads: [], absentNames: ["plain"] });
  expect(saved).toMatchObject({ state: "completed", answer: { result: { tasks: [{ name: "plain" }] } } });
  await vi.waitFor(() => {
    const now = workspace.snapshot().value;
    expect(now?.draftCheck).toBe("checked");
    expect(now?.heads.draftId).not.toBe(before?.draftId);
    expect([...(draft.snapshot().value?.tasks.values() ?? [])]).toMatchObject([{ name: "plain", source }]);
  }, 30_000);

  const Names = () => [...(draft.useSnapshot().value?.tasks.values() ?? [])].map(({ name }) => name).join();
  expect(textOf(markup(Names, {}))).toBe("plain");
  expect(live.snapshot().value?.tasks.size).toBe(0);
  expect(workspace.snapshot().value?.heads).toMatchObject({ liveId: before?.liveId, codeSeq: before?.codeSeq });
  for (const stop of stops) {
    stop();
  }
});

test("a save that rests on a name which moved since its author looked is refused", { timeout: 60_000 }, async () => {
  const { via } = await openedConsole();
  const { saveEdits } = await import("../../packages/web/src/saved/command.js");
  const { draft } = await import("../../packages/web/src/saved/members.js");
  const { refreshWorkspace } = await import("../../packages/web/src/saved/workspace.js");
  const source = "export default () => 1;\n";
  const createTask = (name: string) => ({ op: "createTask" as const, name, source });
  const { tasks } = await savedBy(via, [createTask("foo"), createTask("other")]);
  const stop = draft.subscribe(() => undefined);
  const shown = (...names: string[]) =>
    vi.waitFor(() => {
      const { value } = draft.snapshot();
      expect([...(value?.tasks.values() ?? [])].map(({ name }) => name).sort()).toEqual(names);
      const foo = [...(value?.tasks.values() ?? [])].find(({ name }) => name === "foo") ?? expect.fail();
      return { taskId: foo.taskId, versionId: foo.versionId };
    }, 10_000);
  const seen = await shown("foo", "other");

  const renames = tasks.map(({ name, taskId }) => ({ op: "renameTask", taskId, name: name === "foo" ? "old" : "foo" }));
  await savedBy(
    via,
    renames,
    tasks.map(({ taskId, versionId }) => ({ taskId, versionId })),
  );
  await refreshWorkspace();
  const moved = await shown("foo", "old");
  const caller = { ...createTask("caller"), tools: [{ alias: "foo", select: "foo" }] };
  const edits = { edits: [caller], versions: [], absentNames: ["caller"] };
  expect(await saveEdits("create", { ...edits, reads: [seen] })).toMatchObject({
    state: "refused",
    error: { details: { reason: "stale", failed: { precondition: "read", taskId: seen.taskId } } },
  });
  expect(await saveEdits("create", { ...edits, reads: [moved] })).toMatchObject({ state: "completed" });
  stop();
});

type Edits = Parameters<typeof saveEdits>[1];
/** The task as `draft` shows it, and its case as its author saw it. */
interface Shown {
  readonly task: { readonly taskId: string; readonly versionId: string; readonly name: string };
  readonly seenCase: { readonly caseId: string; readonly versionId: string };
}

/** What is typed elsewhere than in the task, as it is sent once it is saved. */
const elsewhere = {
  "its case": ({ seenCase }: Shown): Partial<Edits> => ({
    versions: [seenCase],
    edits: [{ op: "editCase", caseId: seenCase.caseId, inputText: "[]" }],
  }),
  "a new case of it": ({ task: { taskId, versionId } }: Shown): Partial<Edits> => ({
    reads: [{ taskId, versionId }],
    edits: [{ op: "createCase", taskId, name: "two", inputText: "{}" }],
  }),
  "a caller that newly chooses it": ({ task: { taskId, versionId, name } }: Shown): Partial<Edits> => ({
    reads: [{ taskId, versionId }],
    edits: [{ op: "createTask", name: "caller", source: "", tools: [{ alias: "called", select: name }] }],
  }),
};

/** A page in which a task was typed in, and then elsewhere. `told` has each place that was saved, and its outcome. */
async function typedPage(place: keyof typeof elsewhere) {
  const { via } = await openedConsole();
  const command = await import("../../packages/web/src/saved/command.js");
  const { draft } = await import("../../packages/web/src/saved/members.js");
  const { flush, setPending } = await import("../../packages/web/src/saved/pending.js");
  const { tasks, cases } = await savedBy(via, [
    { op: "createTask", name: "plain", source: "export default () => 1;\n" },
    { op: "createCase", taskName: "plain", name: "one", inputText: "{}" },
  ]);
  const { taskId = "", versionId = "" } = tasks[0] ?? {};
  const { caseId = "", versionId: caseVersion = "" } = cases[0] ?? {};
  onTestFinished(draft.subscribe(() => undefined));
  const shown = () => draft.snapshot().value?.tasks.get(taskId) ?? expect.fail("The task is not shown");
  await vi.waitFor(shown, 10_000);

  const told: (readonly [place: string, state: string | undefined])[] = [];
  const type = (name: string, editsNow: () => Partial<Edits>) => {
    const takeBack = setPending(name, async () => {
      const edits = { edits: [], versions: [], reads: [], absentNames: [], ...editsNow() };
      const settled = await command.saveEdits(name, edits);
      told.push([name, settled?.state]);
      if (settled?.state === "completed") {
        takeBack();
      }
    });
  };
  type("the task", () => ({
    versions: [{ taskId, versionId }],
    edits: [{ op: "renameTask", taskId, name: "renamed" }],
  }));
  type(place, () => elsewhere[place]({ task: shown(), seenCase: { caseId, versionId: caseVersion } }));
  return { flush, told };
}

const places = Object.keys(elsewhere) as (keyof typeof elsewhere)[];

test.each(places)("a task and %s are both saved by one flush", { timeout: 60_000 }, async place => {
  const { flush, told } = await typedPage(place);
  const isSaved = await flush();
  expect(told).toEqual(["the task", place].map(name => [name, "completed"]));
  expect(isSaved).toBe(true);
});

test("two flushes at once save each place once, and refuse none", { timeout: 60_000 }, async () => {
  const { flush, told } = await typedPage("its case");
  const areSaved = await Promise.all([flush(), flush()]);
  expect(told).toEqual(["the task", "its case"].map(name => [name, "completed"]));
  expect(areSaved).toEqual([true, true]);
});
