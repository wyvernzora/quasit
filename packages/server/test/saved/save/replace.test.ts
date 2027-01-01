import { expect, it } from "vitest";

import { decodeTask } from "../../../src/saved/save/authored.js";
import { noMatch, overlappingMatches, saveBreakingCaller } from "../../support/saved/examples.js";
import { observe, prepare, prepared, taskAt, version } from "../../support/saved/saving.js";

const tasksOf = (tasks: readonly { taskId: string; versionId: string; name: string; source: string }[]) =>
  tasks.map(({ taskId, versionId, name, source }) => ({ id: taskId, version: versionId, name, source }));

it("replaces the only match with the text as it is written", async () => {
  const { given, request, expected } = saveBreakingCaller;
  const observed = observe({ tasks: tasksOf(given.tasks) });
  const { newTasks, members } = await prepared(
    { versions: [taskAt("t1", "tv1")], reads: [taskAt("t2", "tv2")], edits: request.edits as never },
    observed,
  );
  expect(newTasks.map(({ authored }) => decodeTask(authored).source)).toEqual([expected.result.tasks[0].source]);
  expect(members.tasks.slice(1)).toEqual(observed.draft.tasks.slice(1));
});

it.each([
  ["no match", noMatch],
  ["two matches that overlap", overlappingMatches],
])("names the second edit for %s, and gives nothing of the first", async (_case, { given, request, expected }) => {
  const observed = observe({ tasks: tasksOf(given.tasks) });
  const { edits } = request;
  const versions = request.versions.map(({ taskId, versionId }) => taskAt(taskId, versionId));
  const preparation = await prepare({ versions, edits }, observed);
  expect(preparation).toEqual({
    state: "conflict",
    requestId: expect.stringMatching(/\.nonce-1$/) as string,
    failed: expected.failed,
  });
  expect(observed).toEqual(observe({ tasks: tasksOf(given.tasks) }));
});

it("replaces in what an earlier edit of the request left", async () => {
  const observed = observe({ tasks: [{ id: "a", name: "one", source: "1 2" }] });
  const step = (oldText: string, newText: string) => ({ op: "replace", taskId: "a", oldText, newText }) as never;
  const edits = [step("1", "2 3"), step("2 3 2", "4")];
  const { newTasks } = await prepared({ versions: [taskAt("a")], edits }, observed);
  expect(newTasks.map(({ authored }) => decodeTask(authored).source)).toEqual(["4"]);
  expect(newTasks[0]?.member.version).not.toBe(version("a-v1"));
});
