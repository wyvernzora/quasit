import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { refusal, savedApi, workspaceOf } from "../support/saved-api.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** What the server tells of the workspace, in which `selected` names the thing that is followed. */
const serverState = () => ({ isDown: false, restoreEpoch: "1", selected: "s1", reads: 0 });

const following = (...answers: (() => Response | Promise<Response>)[]) => followingOn(serverState(), ...answers);

/** A page that follows the thing, and a server whose answers to the reads of it are `answers`. */
async function followingOn(server: ReturnType<typeof serverState>, ...answers: (() => Response | Promise<Response>)[]) {
  const selection = () => workspaceOf({ restoreEpoch: server.restoreEpoch }, { liveSnapshotId: server.selected });
  savedApi({
    "/v2/workspace": () => (server.isDown ? refusal(500) : Response.json(selection())),
    "/thing": () => {
      server.reads += 1;
      return answers.shift()?.() ?? Response.json(selection());
    },
  });
  vi.stubGlobal("document", { visibilityState: "visible" });
  const { via } = await import("../../src/api/client.js");
  const { followed } = await import("../../src/saved/followed.js");
  const thing = followed<string>({
    keyOf: ({ liveSnapshotId }) => liveSnapshotId,
    read: async () => {
      const { heads, liveSnapshotId } = (await via("/thing", { method: "GET" })) as ReturnType<typeof workspaceOf>;
      return { heads, key: liveSnapshotId, value: "value of " + liveSnapshotId };
    },
  });
  thing.subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  return { server, thing };
}

test("a read that came too late is made again with the next poll, not at once", async () => {
  const { server, thing } = await following(...Array.from({ length: 20 }, () => () => refusal(409, "stale")));
  expect(server.reads).toBe(1);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(server.reads).toBe(2);
  expect(thing.snapshot()).toEqual({});
});

test("why the workspace cannot be read is told until it is read once", async () => {
  const late = () => refusal(409, "stale");
  const { server, thing } = await followingOn({ ...serverState(), isDown: true }, late);
  expect(thing.snapshot()).toEqual({ error: "The server failed. Its log says why." });
  server.isDown = false;
  await vi.advanceTimersByTimeAsync(5_000);
  expect([thing.snapshot(), server.reads]).toEqual([{}, 1]);
  await vi.advanceTimersByTimeAsync(5_000);
  server.isDown = true;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(thing.snapshot()).toEqual({ value: "value of s1" });
});

async function afterNextPoll() {
  await new Promise(resolve => setTimeout(resolve, 6_000));
  return Response.json(workspaceOf());
}

test("an answer from before a restore is not held", async () => {
  const { server } = await following(afterNextPoll);
  server.restoreEpoch = "2";
  await vi.advanceTimersByTimeAsync(5_500);
  expect(server.reads).toBe(2);
});

test("what is selected while a read goes on is read right after it", async () => {
  const { server, thing } = await following(afterNextPoll);
  server.selected = "s2";
  await vi.advanceTimersByTimeAsync(5_500);
  expect(thing.snapshot()).toEqual({ value: "value of s2" });
  expect(server.reads).toBe(2);
});

test("what is held is told without an error once it is selected again", async () => {
  const { server, thing } = await following(
    () => Response.json(workspaceOf()),
    () => refusal(503),
  );
  server.selected = "s2";
  await vi.advanceTimersByTimeAsync(5_000);
  expect(thing.snapshot()).toEqual({
    value: "value of s1",
    error: "The server cannot do this now.",
  });
  server.selected = "s1";
  await vi.advanceTimersByTimeAsync(5_000);
  expect(thing.snapshot()).toEqual({ value: "value of s1" });
  expect(server.reads).toBe(2);
});
