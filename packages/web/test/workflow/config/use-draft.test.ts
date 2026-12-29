import { expect, test, vi } from "vitest";

import { publishedState, readPublished } from "../../../src/version/published.js";
import { afterSave, draftHolder } from "../../../src/workflow/config/use-draft.js";

test("a finished save drops only the draft it sent: not another page's, nor one typed in since", () => {
  const sent = { name: "a" };
  expect(afterSave({ key: "w1", value: sent }, "w1", sent)).toBeUndefined();
  const other = { key: "w2", value: sent };
  expect(afterSave(other, "w1", sent)).toBe(other);
  const typed = { key: "w1", value: { name: "ab" } };
  expect(afterSave(typed, "w1", sent)).toBe(typed);
  expect(afterSave(undefined, "w1", sent)).toBeUndefined();
});

test("a held form outlives the component that showed it when another commit is followed, and tells the next", async () => {
  const commits = ["c0", "c1"];
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ commit: commits.shift() })));
  await readPublished();
  const holder = draftHolder<string>();
  const leave = holder.subscribe(() => undefined);
  holder.hold({ key: "w1", value: "half" });
  await readPublished();
  expect(publishedState().round).toBe(1);
  leave();
  expect(holder.held()).toEqual({ key: "w1", value: "half" });
  const changed = vi.fn();
  holder.subscribe(changed);
  holder.hold(undefined);
  expect(changed).toHaveBeenCalledOnce();
  expect(holder.held()).toBeUndefined();
  vi.unstubAllGlobals();
});
