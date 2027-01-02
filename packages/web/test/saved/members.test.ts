import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { headsOf, refusal, savedApi, workspaceOf } from "../support/saved-api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A server of a Draft and of what is live, which answers at most two tasks whole at once. */
function twoSets(versions: Record<string, string>) {
  const server = {
    heads: headsOf(),
    draft: versions,
    live: versions,
    asked: [] as string[][],
    label: {} as { readonly name?: string; readonly setId?: string },
    sets: [] as { readonly setId: string; readonly name: string }[],
    meanwhile: () => Promise.resolve(),
  };
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf(server.heads, { sets: server.sets })),
    "/v2/workspace/read": async body => {
      const { activationId, list, taskIds } = JSON.parse(body) as Record<string, unknown> & { taskIds: string[] };
      const set = activationId === undefined ? server.draft : server.live;
      const taskOf = (taskId: string) => ({ taskId, versionId: set[taskId] });
      const listedOf = (taskId: string) => ({ ...taskOf(taskId), name: taskId, setId: null, ...server.label });
      const ofSet = { heads: server.heads, snapshotId: activationId === undefined ? server.heads.draftId : "s1" };
      if (list) {
        const listed = { tasks: Object.keys(set).map(listedOf), cases: [] };
        return Response.json({ ...ofSet, tasks: [], cases: [], list: listed });
      }
      server.asked.push(taskIds);
      await server.meanwhile();
      return taskIds.length > 2
        ? refusal(422, "selection_too_large")
        : Response.json({ ...ofSet, tasks: taskIds.map(taskOf), cases: [] });
    },
  });
  return server;
}

async function followedSets() {
  const { draft, live } = await import("../../src/saved/members.js");
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  const stops = [draft, live].map(store => store.subscribe(() => undefined));
  onTestFinished(() => {
    for (const stop of stops) {
      stop();
    }
  });
  const versionsOf = ({ snapshot }: typeof draft) =>
    [...(snapshot().value?.tasks.values() ?? [])].map(({ versionId }) => versionId);
  const shown = (...expected: readonly string[][]) =>
    vi.waitFor(() => {
      expect([draft, live].map(versionsOf)).toEqual(expected);
    });
  return { refreshWorkspace, shown };
}

test("reads whole only the versions that are new, in halves where they are too large", async () => {
  const server = twoSets({ a: "a1", b: "b1", c: "c1" });
  const { refreshWorkspace, shown } = await followedSets();
  await shown(["a1", "b1", "c1"], ["a1", "b1", "c1"]);
  expect(server.asked).toEqual([["a", "b", "c"], ["a", "b"], ["c"]]);

  server.asked = [];
  server.draft = { a: "a1", b: "b2", c: "c1" };
  server.heads = headsOf({ draftId: "d2", visibleSeq: "2" });
  await refreshWorkspace();
  await shown(["a1", "b2", "c1"], ["a1", "b1", "c1"]);
  expect(server.asked).toEqual([["b"]]);
});

test("a task is told by its set and its name as both are called now, without being read whole again", async () => {
  const server = twoSets({ a: "a1" });
  const { refreshWorkspace, shown } = await followedSets();
  await shown(["a1"], ["a1"]);
  const { draft, live } = await import("../../src/saved/members.js");
  server.asked = [];
  server.label = { name: "greet", setId: "s1" };
  server.sets = [{ setId: "s1", name: "letters" }];
  server.heads = headsOf({ labelSeq: "2", visibleSeq: "2" });
  await refreshWorkspace();
  await vi.waitFor(() => {
    expect([draft, live].map(({ snapshot }) => snapshot().value?.tasks.get("a")?.name)).toEqual([
      "letters/greet",
      "letters/greet",
    ]);
  });
  expect(server.asked).toEqual([]);
});

test("a restore in the middle of a read leaves no task out, and nothing known is read again", async () => {
  const server = twoSets({ a: "a1" });
  const { refreshWorkspace, shown } = await followedSets();
  await shown(["a1"], ["a1"]);

  server.asked = [];
  server.draft = { a: "a1", b: "b1" };
  server.heads = headsOf({ draftId: "d2", visibleSeq: "2" });
  server.meanwhile = async () => {
    server.meanwhile = () => Promise.resolve();
    await refreshWorkspace();
  };
  const polled = refreshWorkspace();
  server.heads = headsOf({ restoreEpoch: "2", draftId: "d2", visibleSeq: "2" });
  await polled;
  await shown(["a1", "b1"], ["a1"]);
  expect(server.asked).toEqual([["b"]]);
});
