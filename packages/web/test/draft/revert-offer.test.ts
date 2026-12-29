import { expect, test } from "vitest";

import { taskRevert, without } from "../../src/draft/overlay.js";
import { revertOffer } from "../../src/draft/revert-offer.js";
import { answerOf, taskAt } from "../support/fake-tasks.js";

const published = answerOf([taskAt("tasks/a"), taskAt("tasks/a/b")]);
const deleted = { "tasks/a/b/task.yaml": null, "tasks/a/b/task.ts": null };
/** The tasks read under a draft that deletes `a/b`. */
const working = { data: answerOf([taskAt("tasks/a")]), published };
const files = (entries: Record<string, string | null>) => new Map(Object.entries(entries));

test("reverting a task leaves the draft's deletion of a task inside it", () => {
  const draft = files({ "tasks/a/task.ts": "a1", ...deleted });
  const offer = revertOffer({ name: "a", path: "tasks/a" }, draft, working);
  expect(offer?.words.body).toBe("Its 1 changed file returns to the published version. This cannot be undone.");
  expect(without(draft, [{ revert: taskRevert("tasks/a", offer?.paths ?? []) }])).toEqual(files(deleted));
});

test("a task is not offered to be reverted for the deletion of a task inside it, which is itself", () => {
  expect(revertOffer({ name: "a", path: "tasks/a" }, files(deleted), working)).toBeUndefined();
  expect(revertOffer({ name: "a/b", path: "tasks/a/b" }, files(deleted), working)?.words.title).toBe(
    "Revert a/b to Published?",
  );
});

test("a revert removes a task only the draft has, restores Published's, and is not offered while that is unknown", () => {
  const draft = files({ "tasks/new/task.yaml": "y" });
  const title = (tasks: Parameters<typeof revertOffer>[2]) =>
    revertOffer({ name: "new", path: "tasks/new" }, draft, tasks)?.words.title;
  expect(title(working)).toBe("Remove new from the draft?");
  expect(title({ ...working, published: answerOf([taskAt("tasks/new")]) })).toBe("Revert new to Published?");
  expect(title({ ...working, published: undefined })).toBeUndefined();
});
