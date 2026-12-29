import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { fakeDrafts, settle } from "../support/fake-drafts.js";

let server: ReturnType<typeof fakeDrafts>;

beforeEach(() => {
  vi.useFakeTimers();
  server = fakeDrafts();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const mine = { "tasks/x/task.yaml": "mine", "tasks/x/task.ts": "mine" };

/** A page that read the draft, and then creates the task `x`: how its creation ended. */
async function creating(meanwhile: () => void = () => undefined) {
  vi.resetModules();
  const store = await import("../../src/draft/store.js");
  await store.loadDraft();
  meanwhile();
  const ended = store.createFiles(new Map(Object.entries(mine))).then(
    () => "created",
    () => "refused",
  );
  await settle();
  return { ...store, ended };
}

test("a new task's files are written at once, in one write, over what the draft holds", async () => {
  server.held = { version: ++server.last, overlay: { "tasks/y/task.ts": "y1" } };
  const { draftState, ended } = await creating();
  expect(server.puts.map(({ body }) => body)).toEqual([{ version: 1, overlay: { "tasks/y/task.ts": "y1", ...mine } }]);
  expect(draftState().saving).toBe(true);
  server.puts[0]?.answer();
  expect(await ended).toBe("created");
  expect(draftState().saving).toBe(false);
  expect(Object.fromEntries(draftState().stored)).toEqual({ "tasks/y/task.ts": "y1", ...mine });
});

test("a creation beside a write in flight is refused, sends nothing and loses no typed text", async () => {
  const { typed, createFiles } = await creating();
  server.puts[0]?.answer();
  await settle();
  typed("tasks/y/task.ts", "typed", undefined);
  await vi.advanceTimersByTimeAsync(1000);
  typed("tasks/y/task.ts", "typed again", undefined);
  const beside = createFiles(new Map([["tasks/z/task.ts", "z"]])).then(
    () => "created",
    (refused: unknown) => (refused as Error).message,
  );
  await settle();
  expect(server.puts).toHaveLength(2);
  expect(await beside).toBe("The draft is being saved");
  server.auto = true;
  server.puts[1]?.answer();
  await vi.advanceTimersByTimeAsync(1000);
  expect(server.held?.overlay).toMatchObject({ "tasks/y/task.ts": "typed again" });
});

test("a read of the draft begun before a creation is answered does not replace what it stored", async () => {
  const { draftState, readDraftNow, ended } = await creating();
  server.holdReads = true;
  void readDraftNow();
  server.puts[0]?.answer();
  expect(await ended).toBe("created");
  server.reads[0]?.answer();
  await settle();
  expect(Object.fromEntries(draftState().stored)).toEqual(mine);
});

test("a creation the server refuses is sent once, though the draft read again holds nothing of the task", async () => {
  server.auto = true;
  // Another client created the task and published it, which leaves a draft without files on a new commit.
  const { draftState, retry, ended } = await creating(() => {
    server.commit = "c1";
    server.held = { version: ++server.last, overlay: {} };
  });
  retry();
  await settle();
  expect(server.puts).toHaveLength(1);
  expect(await ended).toBe("refused");
  expect(server.held?.overlay).toEqual({});
  expect(draftState()).toMatchObject({ version: 1, saving: false, failure: undefined, files: new Map() });
});

test("a creation whose answer is lost is refused, and the draft read again tells that it holds the task", async () => {
  const { draftState, ended } = await creating();
  server.puts[0]?.drop(true);
  expect(await ended).toBe("refused");
  await settle();
  expect(Object.fromEntries(draftState().files)).toEqual(mine);
});

test("what is typed while a creation is under way is written after it, though it is refused", async () => {
  const { typed, ended } = await creating();
  typed("tasks/y/task.ts", "typed", undefined);
  server.held = { version: ++server.last, overlay: { "tasks/z/task.ts": "theirs" } };
  server.auto = true;
  server.puts[0]?.answer();
  expect(await ended).toBe("refused");
  await settle();
  expect(server.held.overlay).toEqual({ "tasks/z/task.ts": "theirs", "tasks/y/task.ts": "typed" });
});
