import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { SaveRequest } from "@quasit/api/internal";

import { inConflict, isDirty } from "../../src/draft/edits/state.js";
import { markup } from "../support/markup.js";
import { refusal } from "../support/saved-api.js";
import { draftServer, savedTask } from "../support/saved-draft.js";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { visibilityState: "visible" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The session of the first task, with what its page shows of it, and the time its edits wait before they are saved. */
async function openedSession(...tasks: ReturnType<typeof savedTask>[]) {
  const server = draftServer(...tasks);
  const { sessionOf } = await import("../../src/draft/session.js");
  const session = sessionOf(tasks[0] ?? savedTask(), server.heads);
  session.subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
  const shown = () => {
    const { edits, refusal: why } = session.snapshot();
    const { current, mine } = edits;
    return { mine: mine.values.source, theirs: current.values.source, isConflict: inConflict(edits), why };
  };
  const sources = () => server.saves.map(({ edits: [edit] }) => edit && "source" in edit && edit.source);
  return { server, session, shown, sources, isSaved: () => !isDirty(session.snapshot().edits) };
}

test("what is typed is saved once the typing pauses, and one save at a time", async () => {
  const { server, session, sources, isSaved } = await openedSession(savedTask());
  const { isPending } = await import("../../src/saved/pending.js");
  const held = Promise.withResolvers<Response>();
  const heldNext = Promise.withResolvers<Response>();
  server.answers.push(
    () => held.promise,
    () => heldNext.promise,
  );
  session.edit({ source: "B" });
  await vi.advanceTimersByTimeAsync(600);
  session.edit({ source: "C" });
  await vi.advanceTimersByTimeAsync(600);
  expect([sources(), isPending()]).toEqual([[], true]);
  await vi.advanceTimersByTimeAsync(400);
  expect(sources()).toEqual(["C"]);
  expect(server.saves[0]?.edits).toEqual([{ op: "editTask", taskId: "t1", source: "C" }]);

  session.edit({ source: "D" });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(sources()).toEqual(["C"]);
  server.put(savedTask({ source: "C", versionId: "t1-2" }));
  const result = { draftId: server.heads.draftId, tasks: [{ taskId: "t1", versionId: "t1-2" }] };
  held.resolve(Response.json({ state: "completed", result, heads: server.heads }));
  await vi.advanceTimersByTimeAsync(0);
  expect(sources()).toEqual(["C", "D"]);
  expect(server.saves[1]?.versions).toEqual([{ taskId: "t1", versionId: "t1-2" }]);
  expect(isPending()).toBe(true);
  heldNext.resolve(Response.json({ state: "completed", result, heads: server.heads }));
  await vi.advanceTimersByTimeAsync(0);
  expect([isSaved(), isPending()]).toEqual([true, false]);
});

test("what was refused is kept, and sent again only when asked for or edited", async () => {
  const { server, session, shown, sources, isSaved } = await openedSession(savedTask());
  server.answers.push(() => refusal(422, "text_too_large"));
  session.edit({ source: "B" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sources()).toEqual(["B"]);
  expect(shown()).toMatchObject({ mine: "B", why: expect.stringContaining("refused") as string });
  await session.save();
  expect([sources(), isSaved()]).toEqual([["B", "B"], true]);
});

test("a save is sent again when something was published under it", async () => {
  const { server, session, sources, isSaved } = await openedSession(savedTask());
  server.answers.push(() =>
    Response.json({ code: "conflict", reason: "stale", failed: { precondition: "codeSeq" } }, { status: 409 }),
  );
  session.edit({ source: "B" });
  await vi.advanceTimersByTimeAsync(1_000);
  expect([sources(), isSaved()]).toEqual([["B", "B"], true]);
});

test("the same task changed elsewhere shows both versions until one is chosen", async () => {
  const { server, session, shown, sources } = await openedSession(savedTask());
  session.edit({ source: "B" });
  server.put(savedTask({ source: "Z", description: "Theirs", versionId: "t1-2" }));
  server.answers.push(() =>
    Response.json({ code: "conflict", reason: "stale", failed: { precondition: "version" } }, { status: 409 }),
  );
  await vi.advanceTimersByTimeAsync(10_000);
  expect(shown()).toMatchObject({ mine: "B", theirs: "Z", isConflict: true });
  expect(sources()).toEqual(["B"]);

  session.keep("mine");
  await vi.advanceTimersByTimeAsync(0);
  expect(server.saves[1]).toMatchObject({
    edits: [{ op: "editTask", taskId: "t1", source: "B" }],
    versions: [{ versionId: "t1-2" }],
  });
  expect(session.snapshot().edits.mine.values).toMatchObject({ source: "B", description: "Theirs" });
});

test("another task changed elsewhere, or a publication, shows nothing and loses nothing", async () => {
  const { server, session, shown, isSaved } = await openedSession(savedTask(), savedTask({ taskId: "t2" }));
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  const { draft } = await import("../../src/saved/members.js");
  const unchanged = { mine: "B", theirs: "A", isConflict: false, why: undefined };
  session.edit({ source: "B" });
  for (const change of [
    () => {
      server.put(savedTask({ taskId: "t2", versionId: "t2-2", source: "Z" }));
    },
    () => {
      server.move({ liveId: "a2", codeSeq: "2" });
    },
  ]) {
    change();
    await refreshWorkspace();
    await vi.advanceTimersByTimeAsync(100);
    expect(draft.snapshot().value?.snapshotId).toBe(server.heads.draftId);
    expect(shown()).toEqual(unchanged);
  }
  await vi.advanceTimersByTimeAsync(1_000);
  expect([isSaved(), shown().mine]).toEqual([true, "B"]);
});

test("a grant goes along with its task, and never to another that has its name now", async () => {
  const foo = savedTask({ taskId: "t2", name: "foo" });
  const bar = savedTask({ taskId: "t3", name: "bar" });
  const { server, session } = await openedSession(savedTask(), foo, bar);
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  const { linkToTask } = await import("../../src/draft/task-values.js");
  session.edit({ tools: [foo, bar].map(task => ({ alias: task.name, link: linkToTask(task) })) });
  server.tasks.delete("t3");
  server.put(savedTask({ taskId: "t2", name: "renamed", versionId: "t2-2" }), savedTask({ taskId: "t4", name: "bar" }));
  await refreshWorkspace();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(server.saves).toMatchObject([
    {
      reads: [{ taskId: "t2", versionId: "t2-2" }],
      absentNames: ["bar"],
      edits: [
        {
          tools: [
            { alias: "foo", select: "renamed" },
            { alias: "bar", select: "bar" },
          ],
        },
      ],
    },
  ]);
});

test("what a tool pins stays typed when it is broken while its save waits for another", async () => {
  const { server, session, isSaved } = await openedSession(savedTask());
  const { inTurn } = await import("../../src/draft/save.js");
  const held = Promise.withResolvers<undefined>();
  const get = { alias: "get", link: { spelling: "kv/get", target: { kind: "builtin", id: "get" } } } as const;
  void inTurn("other", () => held.promise);
  session.edit({ tools: [{ ...get, withText: "{}" }] });
  await vi.advanceTimersByTimeAsync(1_000);
  session.edit({ tools: [{ ...get, withText: "{" }] });
  held.resolve(undefined);
  await vi.advanceTimersByTimeAsync(5_000);
  expect([server.saves, isSaved()]).toEqual([[], false]);
  expect(session.snapshot().refusal).toContain("not a JSON object");
});

test("a task restored to other values keeps what was typed, beside them", async () => {
  const { server, session, shown } = await openedSession(savedTask());
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  session.edit({ source: "B" });
  server.tasks.set("t1", savedTask({ source: "Z", versionId: "t1-0" }));
  server.move({ restoreEpoch: "2", draftId: "d0" });
  await refreshWorkspace();
  await vi.advanceTimersByTimeAsync(0);
  expect(shown()).toMatchObject({ mine: "B", theirs: "Z", isConflict: true });
});

test("a save from before a restore is not counted when it is answered after it", async () => {
  const { server, session, sources } = await openedSession(savedTask());
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  const held = Promise.withResolvers<Response>();
  server.answers.push(
    () => held.promise,
    () => Promise.withResolvers<Response>().promise,
  );
  session.edit({ source: "B" });
  await vi.advanceTimersByTimeAsync(1_000);
  const { heads } = server;
  server.move({ restoreEpoch: "2", draftId: "d0" });
  await refreshWorkspace();
  await vi.advanceTimersByTimeAsync(0);
  const result = { draftId: "d2", tasks: [{ taskId: "t1", versionId: "t1-2" }] };
  held.resolve(Response.json({ state: "completed", result, heads }));
  await vi.advanceTimersByTimeAsync(2_000);
  expect(sources()).toEqual(["B", "B"]);
  expect(session.snapshot().edits).toMatchObject({
    original: { versionId: "t1-1" },
    sent: { values: { source: "B" } },
  });
});

type Opened = Awaited<ReturnType<typeof openedSession>>;

/** Have the next save wait for what is returned, which applies it, if it is not by then, and answers it. */
function heldSave(server: Opened["server"]) {
  const held = Promise.withResolvers<(request: SaveRequest) => Response>();
  server.answers.push(async request => (await held.promise)(request));
  return held.resolve;
}

/** Read what the server has now. */
async function readNow() {
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  await refreshWorkspace();
  await vi.advanceTimersByTimeAsync(0);
}

async function sendUnderRestore({ server, session }: Opened) {
  const draftRead = Promise.withResolvers<undefined>();
  server.reading = draftRead.promise.then(() => undefined);
  server.move({ restoreEpoch: "2", draftId: "d0" });
  await readNow();
  const answer = heldSave(server);
  await vi.advanceTimersByTimeAsync(1_000);
  draftRead.resolve(undefined);
  await vi.advanceTimersByTimeAsync(0);
  session.edit({ source: "BC" });
  answer(server.save);
}

async function discardBeforeAnswer({ server }: Opened) {
  const answer = heldSave(server);
  await vi.advanceTimersByTimeAsync(1_000);
  const [request] = server.saves;
  const saved = request && server.save(request);
  server.put(savedTask());
  await readNow();
  answer(() => saved ?? refusal(500));
}

async function cancelBeforeRefusal({ server, session }: Opened) {
  const answer = heldSave(server);
  await vi.advanceTimersByTimeAsync(1_000);
  session.takeBack("source");
  answer(() => refusal(422));
}

async function dropBeforeAnswer({ server, session }: Opened) {
  const answer = heldSave(server);
  await vi.advanceTimersByTimeAsync(1_000);
  const [request] = server.saves;
  const saved = request && server.save(request);
  server.tasks.delete("t1");
  server.put();
  await readNow();
  session.keep("theirs");
  answer(() => saved ?? refusal(500));
}

test.each([
  ["is sent under a restore that the draft was not read after", sendUnderRestore, ["B", "BC"], "BC"],
  ["somebody discards before its answer", discardBeforeAnswer, ["B"], "A"],
  ["is refused after its text was cancelled", cancelBeforeRefusal, ["B"], "A"],
  ["is answered after what was typed was dropped", dropBeforeAnswer, ["B"], "A"],
])("a save that %s loses nothing, and brings nothing back", async (_, play, sent, mine) => {
  const opened = await openedSession(savedTask());
  opened.session.edit({ source: "B" });
  await play(opened);
  await vi.advanceTimersByTimeAsync(5_000);
  const requests = new Map(opened.server.saves.map(({ requestId, edits: [edit] }) => [requestId, edit]));
  expect([...requests.values()]).toMatchObject(sent.map(source => ({ source })));
  expect([opened.shown(), opened.isSaved()]).toMatchObject([{ mine, isConflict: false }, true]);
});

/** Leave a save of B that got no answer, with the text typed back to A since. */
async function leaveLostSave({ server, session }: Opened, apply: (request: SaveRequest) => unknown) {
  const { commandOf } = await import("../../src/saved/command.js");
  server.answers.push(request => {
    apply(request);
    return refusal(503);
  });
  server.answers.push(...[1, 2, 3].map(() => () => refusal(503)));
  session.edit({ source: "B" });
  await vi.advanceTimersByTimeAsync(1_000);
  session.edit({ source: "A" });
  await vi.advanceTimersByTimeAsync(15_000);
  commandOf("task/t1").giveUp();
  await vi.advanceTimersByTimeAsync(0);
}

test.each([
  ["before", false],
  ["after", true],
])("a text typed back over a lost save is not dropped when the draft is read %s that is left", async (_, isLate) => {
  const opened = await openedSession(savedTask());
  const { server, session, shown, isSaved } = opened;
  const late = Promise.withResolvers<undefined>();
  await leaveLostSave(opened, request => {
    server.save(request);
    server.put(savedTask({ source: "B", description: "Theirs", versionId: "t1-3" }));
    server.reading = isLate ? late.promise.then(() => undefined) : Promise.resolve();
  });
  expect(isSaved()).toBe(false);
  late.resolve(undefined);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(shown()).toMatchObject({ mine: "A", theirs: "B", isConflict: true });

  const { SaveState } = await import("../../src/draft/save-state.js");
  expect(markup(SaveState, { session })).toContain("Versions of Code");
  session.keep("mine");
  await vi.advanceTimersByTimeAsync(0);
  expect(server.tasks.get("t1")).toMatchObject({ source: "A" });
  expect([shown(), isSaved()]).toMatchObject([{ mine: "A", isConflict: false }, true]);
});

test("a text typed back over a save that never came to the draft is saved without a question", async () => {
  const opened = await openedSession(savedTask());
  await leaveLostSave(opened, () => undefined);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(opened.sources().at(-1)).toBe("A");
  expect([opened.shown(), opened.isSaved()]).toMatchObject([{ mine: "A", isConflict: false }, true]);
});

test("a field taken back is as somebody saved it meanwhile, and nothing is sent", async () => {
  const { server, session, isSaved } = await openedSession(savedTask());
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  server.put(savedTask({ description: "Theirs", versionId: "t1-2" }));
  await refreshWorkspace();
  await vi.advanceTimersByTimeAsync(0);
  session.edit({ description: "Typed" });
  session.takeBack("description");
  await vi.advanceTimersByTimeAsync(5_000);
  expect([server.saves, isSaved(), session.snapshot().edits.mine.values.description]).toEqual([[], true, "Theirs"]);
});

test("what is typed back to what is saved is saved without being sent", async () => {
  const { server, session, isSaved } = await openedSession(savedTask());
  session.edit({ source: "B" });
  session.edit({ source: "A" });
  await vi.advanceTimersByTimeAsync(5_000);
  await expect(session.save()).resolves.toBe(true);
  expect([server.saves, isSaved(), session.snapshot().refusal]).toEqual([[], true, undefined]);
});

test("a conflict shows each field that was typed as the two have it, and names the others that moved", async () => {
  const get = { alias: "get", link: { spelling: "ops/get", target: { kind: "task", id: "t2" } } } as const;
  const { server, session } = await openedSession(savedTask({ tools: [get] }));
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  const { SaveState } = await import("../../src/draft/save-state.js");
  session.edit({ tools: [{ ...get, with: { a: 1 } }] });
  const other = { ...get, link: { ...get.link, target: { kind: "task", id: "t3" } } } as const;
  const tools = [{ ...other, with: { a: 1 }, expected: { input: { type: "object" }, output: {} } }];
  server.put(savedTask({ tools, description: "Theirs", versionId: "t1-2" }));
  await refreshWorkspace();
  await vi.advanceTimersByTimeAsync(0);
  const html = markup(SaveState, { session });
  const [, mine = "", current = ""] = [...html.matchAll(/<pre.*?<\/pre>/gs)].map(([text]) => text);
  expect([mine.includes("t2"), current.includes("t3"), current.includes("expected")]).toEqual([true, true, true]);
  expect(html).toContain("Changed only elsewhere, and kept either way: Description");
  expect(html).not.toContain("Versions of Description");
});

test.each([
  ["is taken back elsewhere", {}],
  ["leaves the fields as they were", { name: "ops/renamed" }],
])("what was typed is saved without another letter once a change %s", async (_, given) => {
  const { server, session, shown, sources } = await openedSession(savedTask());
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  session.edit({ source: "B" });
  server.put(savedTask({ description: "Theirs", versionId: "t1-2" }));
  await refreshWorkspace();
  await vi.advanceTimersByTimeAsync(2_000);
  expect([shown().isConflict, sources()]).toEqual([true, []]);
  server.put(savedTask({ ...given, versionId: "t1-3" }));
  await refreshWorkspace();
  await vi.advanceTimersByTimeAsync(2_000);
  expect([shown().isConflict, sources()]).toEqual([false, ["B"]]);
});

test("a task that is deleted while it is typed into is not saved, and lets go of what was typed", async () => {
  const { server, session, sources } = await openedSession(savedTask(), savedTask({ taskId: "t2" }));
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  const { flush } = await import("../../src/saved/pending.js");
  session.edit({ source: "B" });
  server.tasks.delete("t1");
  server.put();
  await refreshWorkspace();
  await vi.advanceTimersByTimeAsync(5_000);
  expect([session.snapshot().isGone, sources()]).toEqual([true, []]);
  await expect(flush()).resolves.toBe(false);
  session.keep("theirs");
  await expect(flush()).resolves.toBe(true);
});
