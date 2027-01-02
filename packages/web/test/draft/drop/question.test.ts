import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { refusal } from "../../support/saved-api.js";
import { draftServer, savedTask } from "../../support/saved-draft.js";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { visibilityState: "visible" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Why a save is refused that was made before something was published. */
const isBehind = { code: "conflict", reason: "stale", failed: { precondition: "codeSeq" } };

/** A task of which nobody knows whether what was typed is saved, and the question whether it goes. */
async function askedOverLostSave() {
  const server = draftServer(savedTask());
  const { saveCommandOf, sessionOf } = await import("../../../src/draft/session.js");
  const { carryOut, questionOf } = await import("../../../src/draft/drop/question.js");
  const session = sessionOf(savedTask(), server.heads);
  session.subscribe(() => undefined);
  server.answers.push(...Array.from({ length: 4 }, () => () => refusal(503)));
  session.edit({ source: "B" });
  await vi.advanceTimersByTimeAsync(20_000);
  const command = saveCommandOf("t1");
  expect(command.state()).toBe("unknown");
  const question = await questionOf({ taskId: "t1" });
  if (typeof question === "string") {
    return expect.fail("There is no question: " + question);
  }
  const ended = async () => {
    const carried = carryOut(question);
    await vi.advanceTimersByTimeAsync(20_000);
    return carried;
  };
  const sent = () => server.saves.slice(4).flatMap(({ edits }) => edits.map(({ op }) => op));
  return { server, command, session, ended, sent };
}

test("a save of which nobody knows is not sent after what it saved was dropped", async () => {
  const { command, ended, sent } = await askedOverLostSave();
  await expect(ended()).resolves.toBeUndefined();
  command.askAgain();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(sent()).toEqual(["discardTask"]);
});

test("a save that is just being sent again ends before the drop, which then goes by another draft", async () => {
  const { command, ended, sent } = await askedOverLostSave();
  command.askAgain();
  await expect(ended()).resolves.toContain("It was changed meanwhile");
  expect(sent()).toEqual(["editTask", "discardTask"]);
});

test("a save that is begun anew since something was published ends before the drop", async () => {
  const { server, command, ended, sent } = await askedOverLostSave();
  server.answers.push(
    () => Response.json(isBehind, { status: 409 }),
    () => refusal(503),
  );
  command.askAgain();
  await expect(ended()).resolves.toContain("It was changed meanwhile");
  expect(sent()).toEqual(["editTask", "editTask", "editTask", "discardTask"]);
});

test("a save that was sent before a restore ends before the drop too", async () => {
  const { server, command, ended, sent } = await askedOverLostSave();
  const { refreshWorkspace } = await import("../../../src/saved/workspace.js");
  server.answers.push(async () => {
    server.move({ restoreEpoch: "2" });
    await refreshWorkspace();
    await new Promise(resolve => setTimeout(resolve, 5_000));
    return Response.json(isBehind, { status: 409 });
  });
  command.askAgain();
  await ended();
  expect(sent()).toEqual(["editTask", "editTask", "discardTask"]);
});

test("what is typed after the question stays typed", async () => {
  const { session, ended } = await askedOverLostSave();
  session.edit({ source: "C" });
  await expect(ended()).resolves.toBeUndefined();
  expect(session.snapshot().edits.mine.values.source).toBe("C");
});

test("a version is not taken over what another window saved after the comparison", async () => {
  const server = draftServer(savedTask());
  const { carryOut, questionOf } = await import("../../../src/draft/drop/question.js");
  const taken = { version: savedTask({ versionId: "t1-0", source: "Old" }), when: "1 Jan", seen: "t1-1" };
  const question = await questionOf({ taskId: "t1", taken });
  if (typeof question === "string") {
    return expect.fail("There is no question: " + question);
  }
  server.put(savedTask({ versionId: "t1-2", source: "Theirs" }));
  const why = await carryOut(question);
  expect(server.tasks.get("t1")?.source).toBe("Theirs");
  expect(why).toContain("It was changed meanwhile, so nothing was done.");
});

test("a version of another kind is taken with its kind, and asked about once something typed would be lost", async () => {
  const server = draftServer(savedTask());
  server.published.push(savedTask());
  const { sessionOf } = await import("../../../src/draft/session.js");
  const { questionOf } = await import("../../../src/draft/drop/question.js");
  const version = savedTask({ versionId: "t1-0", source: "Old", driver: "inference" });
  const asked = { taskId: "t1", taken: { version, when: "1 Jan", seen: "t1-1" } };
  const edits = [{ op: "editTask", taskId: "t1", source: "Old", driver: "inference" }];
  await expect(questionOf(asked)).resolves.toMatchObject({ isSafe: true, request: { edits } });
  const session = sessionOf(savedTask(), server.heads);
  session.subscribe(() => undefined);
  server.answers.push(...Array.from({ length: 4 }, () => () => refusal(503)));
  session.edit({ source: "B" });
  await vi.advanceTimersByTimeAsync(20_000);
  await expect(questionOf(asked)).resolves.toMatchObject({ isSafe: false });
});
