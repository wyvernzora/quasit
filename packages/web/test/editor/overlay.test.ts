import { expect, test } from "vitest";

import {
  afterSave,
  changes,
  create,
  edit,
  keepMine,
  overlaid,
  remove,
  revert,
  sent,
} from "../../src/editor/overlay.js";

const base = { "tasks/a/task.yaml": "a: 1\n", "tasks/a/task.ts": "export default 1;\n" };

test("an edit is kept with the server's text it was made from, and editing back to that text drops it", () => {
  const edited = edit(base, {}, "tasks/a/task.ts", "export default 2;\n");
  expect(edited).toEqual({ "tasks/a/task.ts": { text: "export default 2;\n", base: "export default 1;\n" } });
  expect(overlaid(base, edited)["tasks/a/task.ts"]).toBe("export default 2;\n");
  expect(changes(base, edited)).toEqual([["tasks/a/task.ts", "changed", false]]);
  expect(edit(base, edited, "tasks/a/task.ts", "export default 1;\n")).toEqual({});
});

test("revert undoes one file and leaves the others changed", () => {
  const edited = edit(base, edit(base, {}, "tasks/a/task.ts", "x\n"), "tasks/a/task.yaml", "a: 2\n");
  expect(revert(edited, "tasks/a/task.ts")).toEqual({ "tasks/a/task.yaml": { text: "a: 2\n", base: "a: 1\n" } });
});

test("deleting the server's file sends null, and deleting a file only the overlay adds drops it", () => {
  const deleted = remove(base, {}, "tasks/a/task.ts");
  expect(deleted).toEqual({ "tasks/a/task.ts": { text: null, base: "export default 1;\n" } });
  expect(Object.keys(overlaid(base, deleted))).toEqual(["tasks/a/task.yaml"]);
  expect(changes(base, deleted)).toEqual([["tasks/a/task.ts", "deleted", false]]);
  expect(sent(base, deleted)).toEqual({ "tasks/a/task.ts": null });
  const added = create(base, {}, "tasks/b/task.ts", "export default 3;\n");
  expect(remove(base, added, "tasks/b/task.ts")).toEqual({});
});

test("a new file is added, and one that exists is refused", () => {
  const added = create(base, {}, "tasks/b/task.yaml", "b: 1\n");
  expect(changes(base, added)).toEqual([["tasks/b/task.yaml", "added", false]]);
  expect(() => create(base, added, "tasks/a/task.ts", "x\n")).toThrow("exists already");
  expect(create(base, remove(base, {}, "tasks/a/task.ts"), "tasks/a/task.ts", "y\n")).toEqual({
    "tasks/a/task.ts": { text: "y\n", base: "export default 1;\n" },
  });
});

test("a request carries the changes, and nothing when there is none", () => {
  expect(sent(base, {})).toBeUndefined();
  const overlay = remove(base, create(base, {}, "tasks/b/task.yaml", "b: 1\n"), "tasks/a/task.ts");
  expect(sent(base, overlay)).toEqual({ "tasks/a/task.ts": null, "tasks/b/task.yaml": "b: 1\n" });
});

test("a change whose file changed on the server, or is gone, or appeared, conflicts and is not sent", () => {
  const overlay = edit(
    base,
    create(base, remove(base, {}, "tasks/a/task.yaml"), "tasks/b/task.ts", "b\n"),
    "tasks/a/task.ts",
    "2\n",
  );
  // The server's files now: another workspace on the same port, or edits on its disk.
  const now = { "tasks/a/task.ts": "export default 9;\n", "tasks/b/task.ts": "b on disk\n" };
  expect(changes(now, overlay)).toEqual([
    ["tasks/a/task.ts", "changed", true],
    ["tasks/a/task.yaml", "deleted", true],
    ["tasks/b/task.ts", "added", true],
  ]);
  expect(sent(now, overlay)).toBeUndefined();
  expect(sent({ ...now, "tasks/a/task.ts": "export default 1;\n" }, overlay)).toEqual({ "tasks/a/task.ts": "2\n" });
  // Keeping mine makes the change from the server's current text, so it is sent again; reverting drops it.
  const kept = keepMine(now, overlay, "tasks/a/task.ts");
  expect(kept["tasks/a/task.ts"]).toEqual({ text: "2\n", base: "export default 9;\n" });
  expect(sent(now, kept)).toEqual({ "tasks/a/task.ts": "2\n" });
  expect(Object.keys(revert(overlay, "tasks/a/task.ts"))).toEqual(["tasks/a/task.yaml", "tasks/b/task.ts"]);
  // An edit to a conflicting file keeps what it was made from, so it stays conflicting, an added one included.
  expect(changes(now, edit(now, overlay, "tasks/a/task.ts", "3\n"))[0]).toEqual(["tasks/a/task.ts", "changed", true]);
  expect(edit(now, overlay, "tasks/b/task.ts", "b2\n")["tasks/b/task.ts"]).toEqual({ text: "b2\n", base: null });
});

test("after a save, a change saved as it is now is dropped, and one edited while it was pending is kept", () => {
  const overlay = edit(base, edit(base, {}, "tasks/a/task.ts", "2\n"), "tasks/a/task.yaml", "a: 2\n");
  const saved = sent(base, overlay) ?? {};
  // Typed while the save was pending.
  const typed = edit(base, overlay, "tasks/a/task.yaml", "a: 3\n");
  const answered = { "tasks/a/task.ts": "2\n", "tasks/a/task.yaml": "a: 2\n" };
  const after = afterSave(answered, typed, saved);
  expect(after).toEqual({ "tasks/a/task.yaml": { text: "a: 3\n", base: "a: 2\n" } });
  expect(sent(answered, after)).toEqual({ "tasks/a/task.yaml": "a: 3\n" });
  // A change that was not sent, because it conflicted, stays as it was.
  const conflicting = { "tasks/c/task.ts": { text: "c\n", base: "old\n" } };
  expect(afterSave(answered, { ...typed, ...conflicting }, saved)).toMatchObject(conflicting);
});
