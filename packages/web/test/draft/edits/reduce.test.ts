import { expect, test } from "vitest";

import { type EditEvent, reduceEdits, resolveConflict } from "../../../src/draft/edits/reduce.js";
import { canAutosave, canSubmit, type Edits, inConflict, isDirty, openEdits } from "../../../src/draft/edits/state.js";

import { fields, saved, type TaskFields } from "./task-draft.js";

type Event = EditEvent<TaskFields>;

const play = (edits: Edits<TaskFields>, ...events: Event[]) => events.reduce(reduceEdits<TaskFields>, edits);
const type = (description: string): Event => ({ type: "edited", changes: { description } });
const submit: Event = { type: "submitted" };
const read = (changes: Parameters<typeof saved>[0]): Event => ({ type: "read", read: saved(changes) });
const withText = (description: string): TaskFields => ({ ...fields, description });

const draftB = saved({ versionId: "d42", visibleSeq: "42", values: withText("B") });
const savedB: Event = { type: "saved", generation: 1, accepted: draftB };
const sentB = () => play(openEdits(saved()), type("B"), submit);

test("a save that is answered after more was typed settles only what it sent", () => {
  const typedOn = play(sentB(), type("C"));
  expect(typedOn.sent).toEqual({ generation: 1, base: saved(), values: withText("B") });

  const settled = play(typedOn, savedB);
  expect(settled.original).toEqual(draftB);
  expect(settled.mine).toEqual({ generation: 2, values: withText("C") });
  expect([isDirty(settled), canAutosave(settled)]).toEqual([true, true]);

  const next = play(settled, submit);
  expect(next.sent).toMatchObject({ generation: 2, base: draftB });
});

test("a read older than what is known changes nothing", () => {
  // As text, "9" and "100" sort the other way round.
  const known = play(openEdits(saved({ visibleSeq: "99" })), read({ versionId: "d43", visibleSeq: "100" }), type("B"));
  expect(known.current.versionId).toBe("d43");
  expect(play(known, read({ versionId: "d42", visibleSeq: "9" }))).toBe(known);
  // An answer of that place may be of an earlier save than the last one.
  expect(play(known, read({ versionId: "d42", visibleSeq: "100" })).current.versionId).toBe("d42");
});

const restored = { restoreEpoch: "2", visibleSeq: "7" };

test("a draft read after a restore is taken whatever its place, and gives up the save on its way", () => {
  const met = play(sentB(), read(restored));
  expect(met).toMatchObject({
    original: restored,
    current: restored,
    sent: undefined,
    mine: { values: withText("B") },
  });
  expect([isDirty(met), canAutosave(met)]).toEqual([true, true]);
});

test("a save that was given up settles with its answer or not at all, and one that was dropped never", () => {
  const met = play(sentB(), type("C"), read(restored));
  expect(play(met, { type: "refused" })).toBe(met);
  expect(play(met, savedB)).toMatchObject({ original: draftB, mine: { values: withText("C") }, lost: [] });
  const dropped = resolveConflict(sentB(), fields);
  expect([isDirty(dropped), play(dropped, savedB)]).toEqual([false, dropped]);
});

test("a draft restored to other values is in conflict with what was typed", () => {
  const other = saved({ installationId: "i2", versionId: "d30", visibleSeq: "3", values: withText("Z") });
  const met = play(openEdits(saved()), type("B"), { type: "read", read: other });
  expect(met).toMatchObject({ original: saved(), mine: { values: withText("B") }, current: other });
  expect([inConflict(met), canSubmit(met)]).toEqual([true, false]);
});

test("a draft saved elsewhere leaves the original, what was typed and the current one in view", () => {
  const theirs = saved({ versionId: "d43", visibleSeq: "43", values: withText("Z") });
  const lost = play(sentB(), { type: "refused" }, { type: "read", read: theirs });
  expect(lost).toMatchObject({ original: saved(), mine: { values: withText("B") }, current: theirs });
  expect([inConflict(lost), canSubmit(lost)]).toEqual([true, false]);

  // The save was applied before theirs, whose read came first: nothing typed is left, so theirs is shown.
  const ahead = play(sentB(), { type: "read", read: theirs });
  expect(inConflict(ahead)).toBe(false);
  expect(play(ahead, savedB)).toMatchObject({ original: theirs, mine: { values: withText("Z") }, current: theirs });
  const typedOn = play(ahead, type("C"), savedB);
  expect(typedOn).toMatchObject({ original: draftB, mine: { values: withText("C") }, current: theirs });
  expect(inConflict(typedOn)).toBe(true);
});

test("a conflict ends with the values chosen, over the draft they were compared with", () => {
  const theirs = saved({ versionId: "d43", visibleSeq: "43", values: withText("Z") });
  const conflict = play(openEdits(saved()), type("B"), { type: "read", read: theirs });
  const mine = resolveConflict(conflict, withText("B"));
  expect([inConflict(mine), canAutosave(mine)]).toEqual([false, true]);
  expect(mine).toMatchObject({ original: theirs, mine: { values: withText("B") } });
  const given = resolveConflict(conflict, theirs.values);
  expect([isDirty(given), given.mine.values]).toEqual([false, theirs.values]);
});

test("a refused text is kept, and sent again only when asked for or edited", () => {
  const invalid = play(openEdits(saved()), { type: "edited", changes: { inputSchema: "type: [\r\n" } }, submit);
  const refused = play(invalid, { type: "refused" });
  expect(refused.mine.values).toEqual({ ...fields, inputSchema: "type: [\r\n" });
  expect([canAutosave(refused), canSubmit(refused)]).toEqual([false, true]);
  expect(canAutosave(play(refused, type("B")))).toBe(true);
  expect(play(refused, type(fields.description))).toBe(refused);
});
