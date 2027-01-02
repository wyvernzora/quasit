import { expect, onTestFinished, test, vi } from "vitest";

import { changed, published, saved } from "../../packages/server/test/support/saved/commands.js";
import { taskIdOf } from "../../packages/server/test/support/saved/by-name.js";
import { takingItems } from "../../packages/server/test/support/saved/starting.js";
// Imported before the console's modules, since the editor's library looks at `document` as it loads.
import { withoutEditor } from "../../packages/web/test/support/comparison.js";
import { buttonTag, markup, textOf } from "../../packages/web/test/support/markup.js";

import { openedConsole } from "./opened-console.js";

vi.mock("../../packages/web/src/review/changes/shown-comparison.js", async () =>
  withoutEditor(await import("../../packages/web/src/review/changes/comparison.js")),
);

const timeout = 120_000;
const schema = '{"type":"object"}';
const contract = { description: "Live", inputSchemaText: schema, outputSchemaText: schema };
const task = (name: string, given: object = {}) => ({
  ...{ op: "createTask", name, source: "export default () => ({});\n", ...contract, ...given },
});
const ofCase = (taskName: string, name: string) => ({ op: "createCase", taskName, name, inputText: "{}" });

/** The console over a server on which these are live, with its stores followed as the page does. */
async function openedOver(...edits: readonly object[]) {
  vi.stubGlobal("location", { hash: "#draft" });
  const { via } = await openedConsole();
  const { cases } = await saved(via, edits);
  await published(via);
  const { draft, live } = await import("../../packages/web/src/saved/members.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const { workspace, refreshWorkspace } = await import("../../packages/web/src/saved/workspace.js");
  const { isDraftShown } = await import("../../packages/web/src/saved/pending.js");
  const { carryOut, questionOf } = await import("../../packages/web/src/draft/drop/question.js");
  const { QuestionDetails } = await import("../../packages/web/src/draft/drop/dialog.js");
  const { wordsOf } = await import("../../packages/web/src/draft/drop/words.js");
  const { reviewDraft } = await import("../../packages/web/src/review/opened/follow.js");
  const { DraftReview } = await import("../../packages/web/src/review/view.js");
  const stops = [draft, live, settings, workspace].map(store => store.subscribe(() => undefined));
  onTestFinished(() => {
    stops.forEach(stop => {
      stop();
    });
  });
  const versionsIn = (set: typeof draft) => {
    const { tasks, cases: ofSet } = set.snapshot().value ?? expect.fail("The set is not read");
    return Object.fromEntries([...tasks.values(), ...ofSet].map(each => [each.name, each.versionId]));
  };
  return {
    ...{ via, cases, draft, carryOut },
    /** The versions of the draft as the page shows it once that is what is saved by now, and those that are live. */
    drafted: async () => {
      await refreshWorkspace();
      expect(await isDraftShown()).toBe(true);
      return versionsIn(draft);
    },
    live: () => versionsIn(live),
    ask: async (asked: Parameters<typeof questionOf>[0]) => {
      const question = await questionOf(asked);
      return typeof question === "string" ? expect.fail("There is no question: " + question) : question;
    },
    wordsOf: (question: Parameters<typeof wordsOf>[0]) => ({
      ...wordsOf(question),
      details: textOf(markup(QuestionDetails, { question })).trim(),
    }),
    review: async () => {
      await reviewDraft();
      return textOf(markup(DraftReview, {}));
    },
    reviewed: () => textOf(markup(DraftReview, {})),
    publishButton: () => buttonTag(markup(DraftReview, {}), "Publish"),
  };
}

const ids = (listed: readonly { readonly caseId: string; readonly versionId: string }[]) =>
  listed.map(({ caseId, versionId }) => ({ caseId, versionId }));

test("the changes of one task are dropped, then the whole draft, and then a task is deleted", { timeout }, async () => {
  const page = await openedOver(
    ...[
      task("route", takingItems),
      task("digest"),
      ofCase("route", "kept"),
      ofCase("route", "gone"),
      ofCase("digest", "own"),
    ],
  );
  const { via, cases, ask, carryOut, drafted, live, publishButton, review, wordsOf } = page;
  const [kept, gone, own] = ids(cases);
  const draftedNow = await drafted();
  const [route, digest] = ["route", "digest"].map(name => ({ taskId: taskIdOf(name), versionId: draftedNow[name] }));
  await saved(
    via,
    [
      { op: "editTask", taskId: route?.taskId, description: "Drafted" },
      { op: "editCase", caseId: kept?.caseId, inputText: '{"a":1}' },
      { op: "deleteCase", caseId: gone?.caseId, confirm: true },
      ofCase("route", "added"),
      { op: "deleteTask", taskId: digest?.taskId, cases: [own], confirm: true },
      task("fresh"),
      ofCase("fresh", "first"),
    ],
    [route, kept, gone, digest].map(each => each ?? {}),
  );

  const change = await ask({ taskId: taskIdOf("route") });
  expect(wordsOf(change)).toMatchObject({
    ...{ title: "Drop the changes of route and its saved test cases?", label: "Drop 4 changes" },
    details: "What is lost: Description, 3 cases",
  });
  await expect(carryOut(change)).resolves.toBeUndefined();
  const { digest: ofDigest, own: itsCase, ...untouched } = live();
  await expect(drafted()).resolves.toEqual({
    ...{ ...untouched, fresh: expect.any(String) as string, first: expect.any(String) as string },
  });
  expect(await review()).toContain("2 changed tasks: digest, fresh");

  const back = await ask({ taskId: taskIdOf("digest") });
  expect(wordsOf(back)).toMatchObject({ title: "Bring back digest and its saved test cases?", label: "Bring back" });
  await expect(carryOut(back)).resolves.toBeUndefined();
  await expect(drafted()).resolves.toMatchObject({ digest: ofDigest, own: itsCase });

  const removal = await ask({ taskId: taskIdOf("fresh") });
  expect(wordsOf(removal)).toMatchObject({
    ...{ title: "Remove fresh and its saved test cases?", body: "It was never published, so it is lost." },
    label: "Remove task and 1 case",
  });
  await expect(carryOut(removal)).resolves.toBeUndefined();
  await expect(drafted()).resolves.toEqual(live());
  expect(await review()).toContain("Nothing to publish");

  await saved(
    via,
    [
      { op: "renameTask", taskId: route?.taskId, name: "router" },
      { op: "editTask", taskId: route?.taskId, description: "Drafted" },
      { op: "editCase", caseId: kept?.caseId, inputText: '{"a":1}' },
      { op: "deleteTask", taskId: digest?.taskId, cases: [own], confirm: true },
      task("newer"),
    ],
    [route, kept, digest].map(each => each ?? {}),
  );
  const all = await ask({});
  expect(wordsOf(all)).toMatchObject({
    ...{ title: "Drop the whole draft?", label: "Drop changes of 3 tasks" },
    details: "digest Comes back newer New router Description, 1 case",
  });
  await saved(
    via,
    [{ op: "deleteTask", taskId: taskIdOf("newer"), cases: [], confirm: true }],
    [{ taskId: taskIdOf("newer"), versionId: (await drafted()).newer }],
  );
  const meanwhile = await drafted();
  await expect(carryOut(all)).resolves.toContain("It was changed meanwhile, so nothing was done.");
  await expect(drafted()).resolves.toEqual(meanwhile);
  await expect(carryOut(await ask({}))).resolves.toBeUndefined();
  await expect(drafted()).resolves.toEqual(live());
  expect(Object.keys(live())).toContain("router");
  expect(await review()).toContain("Nothing to publish");

  const taskId = taskIdOf("route");
  await saved(via, [task("caller", { tools: [{ alias: "send", select: "route" }] })]);
  await drafted();
  const nightly = { op: "setAutomation", name: "nightly", enabled: true, taskId, input: {} };
  await changed(via, [{ ...nightly, producer: { kind: "schedule", cron: "@yearly" } }]);
  const deletion = await ask({ taskId, isDeletion: true });
  expect(wordsOf(deletion)).toEqual({
    title: "Delete router and its saved test cases?",
    body: "It goes from the draft now, and from what runs with the next publication. Runs that are over stay to be read.",
    label: "Delete task and 2 cases",
    done: "Deleted router and its saved test cases from the draft.",
    details:
      "It is started by nightly. It is called by caller (in the draft). " +
      "The review then says what stands against publishing. What is lost",
  });
  await expect(carryOut(deletion)).resolves.toBeUndefined();
  const { router, kept: keptCase, gone: goneCase, ...others } = live();
  expect([router, keptCase, goneCase]).not.toContain(undefined);
  await expect(drafted()).resolves.toEqual({ ...others, caller: expect.any(String) as string });
  expect(await review()).toContain("nightly could not start any more");
  expect(publishButton()).toContain('disabled=""');
});

/** The editor of a task, which stays open behind whatever asks. */
async function openedEditor(draft: Awaited<ReturnType<typeof openedOver>>["draft"], name: string) {
  const { sessionOf } = await import("../../packages/web/src/draft/session.js");
  const { isDirty } = await import("../../packages/web/src/draft/edits/state.js");
  const session = sessionOf(draft.snapshot().value?.tasks.get(taskIdOf(name)) ?? expect.fail("No task " + name));
  onTestFinished(session.subscribe(() => undefined));
  const shown = () => {
    const { edits } = session.snapshot();
    return { description: edits.mine.values.description, isTyped: isDirty(edits) };
  };
  return { session, shown };
}

test(
  "a save on its way ends before the question, and no editor brings back what was dropped",
  { timeout },
  async () => {
    const { ask, carryOut, draft, drafted, live, wordsOf } = await openedOver(task("route"));
    await drafted();
    const { session, shown } = await openedEditor(draft, "route");
    const held = Promise.withResolvers<undefined>();
    const { fetch } = globalThis;
    const saves = vi.fn<() => void>();
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      if (path === "/v2/draft/saves") {
        saves();
        await held.promise;
      }
      return fetch(path, init);
    });
    session.edit({ description: "Typed" });
    const saving = session.save();
    await vi.waitFor(() => {
      expect(saves).toHaveBeenCalledOnce();
    });
    session.edit({ description: "Typed on" });
    const asking = ask({ taskId: taskIdOf("route") });
    held.resolve(undefined);
    const question = await asking;
    await saving;
    expect(question.changes[0].after?.description).toBe("Typed on");
    expect(wordsOf(question).label).toBe("Drop 1 change");

    await expect(carryOut(question)).resolves.toBeUndefined();
    expect(shown()).toEqual({ description: "Live", isTyped: false });
    // Longer than an editor waits before it saves.
    await new Promise(resolve => setTimeout(resolve, 1_500));
    expect(saves).toHaveBeenCalledTimes(3);
    await expect(drafted()).resolves.toEqual(live());
  },
);

test(
  "a change of another window is kept, and what could not be saved stays typed until it is dropped",
  {
    timeout,
  },
  async () => {
    const { via, ask, carryOut, draft, drafted, live, wordsOf } = await openedOver(task("route"));
    const { route: versionId } = await drafted();
    const taskId = taskIdOf("route");
    const { session, shown } = await openedEditor(draft, "route");
    const edit = async (description: string, seen: string | undefined) => {
      await saved(via, [{ op: "editTask", taskId, description }], [{ taskId, versionId: seen }]);
      return (await drafted()).route;
    };
    const first = await edit("First", versionId);
    const broken = { alias: "called", target: { kind: "task" as const, id: taskId }, withText: "{" };
    session.edit({ tools: [broken] });

    const question = await ask({ taskId });
    expect(wordsOf(question).details).toContain("What was typed and could not be saved is lost too.");
    const second = await edit("Second", first);
    await expect(carryOut(question)).resolves.toContain("It was changed meanwhile, so nothing was done.");
    await expect(drafted()).resolves.toEqual({ route: second });
    expect(shown().isTyped).toBe(true);

    const again = await ask({ taskId });
    expect(again.changes[0].after?.description).toBe("Second");
    expect(again.request.versions).toEqual([{ taskId, versionId: second }]);
    await expect(carryOut(again)).resolves.toBeUndefined();
    expect(shown()).toEqual({ description: "Live", isTyped: false });
    await expect(drafted()).resolves.toEqual(live());
  },
);

const sourceOf = (word: string) => `export default () => ({ ${word}: true });\n`;

/** The History tab of a task over the same page: its rows, what each changed, and the question that takes one. */
async function openedHistory(taskId: string) {
  const { readBothVersions, readHistory } = await import("../../packages/web/src/saved/history.js");
  const { historyRows } = await import("../../packages/web/src/task/history/rows.js");
  const { BesideDraft, Compared } = await import("../../packages/web/src/task/history/versions.js");
  const rows = async () => historyRows(await readHistory(taskId));
  const both = ({ change, earlier }: Awaited<ReturnType<typeof rows>>[number]) =>
    readBothVersions(taskId, change, earlier);
  return {
    rows,
    told: async () => (await rows()).map(({ word, isLive }) => word + (isLive ? ", live" : "")),
    changes: async () => {
      const shown = [];
      for (const row of await rows()) {
        shown.push(textOf(markup(Compared, await both(row))).trim());
      }
      return shown;
    },
    /** As the button of the oldest version asks, with what stands beside it. */
    oldest: async (seen: string | undefined) => {
      const version = (await both((await rows()).at(-1) ?? expect.fail("No row"))).after ?? expect.fail("Removed");
      const beside = () => textOf(markup(BesideDraft, { version, when: "1 Jan", onTaken: () => undefined }));
      return { version, beside, asked: { taskId, taken: { version, when: "1 Jan", seen: seen ?? "" } } };
    },
  };
}

test(
  "an earlier version is taken into the draft, asked about over a change, and published anew",
  { timeout },
  async () => {
    const taskId = taskIdOf("route");
    const { via, ask, carryOut, draft, drafted, live, review, reviewed, wordsOf } = await openedOver(
      task("route", { source: sourceOf("first") }),
      ofCase("route", "kept"),
    );
    const edit = async (given: object) => {
      const { route: versionId } = await drafted();
      await saved(via, [{ op: "editTask", taskId, ...given }], [{ taskId, versionId }]);
    };
    for (const source of ["second", "third"].map(sourceOf)) {
      await edit({ source });
      await published(via);
    }
    const { told, changes, oldest } = await openedHistory(taskId);
    await expect(told()).resolves.toEqual(["Published, live", "Published", "New"]);
    await expect(changes()).resolves.toEqual([
      `Code -${sourceOf("second")}+${sourceOf("third")}`.trim(),
      `Code -${sourceOf("first")}+${sourceOf("second")}`.trim(),
      expect.stringMatching(/^Code 1 export default \(\) => \(\{ first: true \}\);.*Description 1 Live/s),
    ]);

    const { route: compared } = await drafted();
    const { version, beside, asked } = await oldest(compared);
    expect(beside()).toContain("Take into the draft Nothing runs differently until you publish.");
    await expect(ask(asked)).resolves.toMatchObject({ isSafe: true });
    await expect(ask({ taskId, taken: { ...asked.taken, seen: "older" } })).resolves.toMatchObject({ isSafe: false });

    await edit({ description: "Drafted" });
    const question = await ask({ taskId, taken: { ...asked.taken, seen: (await drafted()).route ?? "" } });
    expect(question.isSafe).toBe(false);
    expect(wordsOf(question)).toMatchObject({
      title: "Take the version of 1 Jan into the draft?",
      details: "What is replaced: Code, description",
    });
    await expect(carryOut(question)).resolves.toBeUndefined();
    await drafted();
    expect(beside()).toContain("The draft has this version.");
    expect(await review()).toContain("1 changed task: route");
    await vi.waitFor(() => {
      expect(reviewed()).toContain(`route Code Drop changes`);
      expect(reviewed()).toContain(`route Code Code -${sourceOf("third")}+${sourceOf("first")}`.trim());
    });

    const { route: liveBefore, kept } = live();
    await published(via);
    await expect(told()).resolves.toEqual(["Published, live", "Published", "Published", "New"]);
    const { route: published4, ...others } = await drafted();
    expect([liveBefore, version.versionId]).not.toContain(published4);
    expect(others).toEqual({ kept });
    expect(draft.snapshot().value?.tasks.get(taskId)?.source).toBe(sourceOf("first"));
  },
);

test("a version that calls a task that is gone is taken, and the review says what is wrong", { timeout }, async () => {
  const taskId = taskIdOf("route");
  const { via, ask, carryOut, drafted, review } = await openedOver(
    task("helper"),
    task("route", { tools: [{ alias: "help", select: "helper" }] }),
  );
  const { helper, route } = await drafted();
  const helperId = taskIdOf("helper");
  await saved(
    via,
    [
      { op: "editTask", taskId, tools: [] },
      { op: "deleteTask", taskId: helperId, cases: [], confirm: true },
    ],
    [
      { taskId, versionId: route },
      { taskId: helperId, versionId: helper },
    ],
  );
  await published(via);
  const { oldest } = await openedHistory(taskId);
  const { asked } = await oldest((await drafted()).route);
  await expect(carryOut(await ask(asked))).resolves.toBeUndefined();
  expect(await review()).toContain("Error: route, tools, help What this binding leads to is not there");
});
