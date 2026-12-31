import { expect, test } from "vitest";

import { type EditEvent, reduceEdits } from "../../../src/draft/edits/reduce.js";
import { canAutosave, canSubmit, type Edits, inConflict, isDirty, openEdits } from "../../../src/draft/edits/state.js";

import { fields, saved, type TaskFields } from "./task-draft.js";

type Event = EditEvent<TaskFields>;

const play = (edits: Edits<TaskFields>, ...events: Event[]) => events.reduce(reduceEdits<TaskFields>, edits);
const begin = (requestId: string): Event => ({ type: "handshakeBegan", requestId });
const meet = (requestId: string, changes: Parameters<typeof saved>[0]): Event => ({
  type: "handshakeRead",
  requestId,
  read: saved(changes),
});
const type = (description: string): Event => ({ type: "edited", changes: { description } });
const submit = (requestId: string): Event => ({ type: "submitted", requestId });
const read = (changes: Parameters<typeof saved>[0]): Event => ({ type: "read", read: saved(changes) });
const withText = (description: string): TaskFields => ({ ...fields, description });

const draftB = saved({ draftId: "d42", visibleSeq: "42", values: withText("B") });
const savedB: Event = { type: "saved", requestId: "r1", generation: 1, accepted: draftB };
const sentB = () => play(openEdits(saved()), type("B"), submit("r1"));

test("a save that is answered after more was typed settles only what it sent", () => {
  const typedOn = play(sentB(), type("C"));
  expect(typedOn.sent).toEqual({ requestId: "r1", generation: 1, base: saved(), values: withText("B") });

  const settled = play(typedOn, savedB);
  expect(settled.original).toEqual(draftB);
  expect(settled.mine).toEqual({ generation: 2, values: withText("C") });
  expect([isDirty(settled), canAutosave(settled)]).toEqual([true, true]);

  const next = play(settled, submit("r2"));
  expect(next.sent).toMatchObject({ requestId: "r2", generation: 2, base: draftB });
  expect(play(next, savedB)).toBe(next);
});

test("a read older than what is known changes nothing", () => {
  // As text, "9" and "100" sort the other way round.
  const known = play(openEdits(saved({ visibleSeq: "99" })), read({ draftId: "d43", visibleSeq: "100" }), type("B"));
  expect(known.current.draftId).toBe("d43");
  expect(play(known, read({ draftId: "d42", visibleSeq: "9" }))).toBe(known);
  expect(play(known, read({ draftId: "d42", visibleSeq: "100" }))).toBe(known);
});

test("another epoch stops every send until a read that began afterwards", () => {
  const restored = { restoreEpoch: "2", visibleSeq: "7" };
  const stopped = play(sentB(), type("C"), read(restored));
  expect(stopped).toMatchObject({ original: saved(), current: saved(), mine: { values: withText("C") } });
  const refused = play(stopped, { type: "refused", requestId: "r1", generation: 1 });
  expect([isDirty(refused), canSubmit(refused)]).toEqual([true, false]);
  expect(play(refused, submit("r2"))).toBe(refused);

  const begun = play(stopped, { type: "handshakeBegan", requestId: "h2" });
  expect(play(begun, meet("h1", restored))).toEqual(play(begun, read(restored)));
  const met = play(begun, { type: "handshakeRead", requestId: "h2", read: saved(restored) });
  expect(met).toMatchObject({ original: restored, sent: undefined, mine: { values: withText("C") } });
  expect(canSubmit(met)).toBe(true);

  expect(play(met, savedB)).toEqual(play(met, { type: "read", read: draftB }));
  const late = play(met, read({ draftId: "d42", visibleSeq: "42" }));
  expect(late).toEqual({ ...met, handshake: { seen: [saved({ draftId: "d42", visibleSeq: "42" })] } });
});

test("a handshake that began before yet another epoch was seen allows no send", () => {
  const epoch2 = { restoreEpoch: "2", visibleSeq: "7" };
  const epoch3 = { restoreEpoch: "3", visibleSeq: "8" };
  const outrun = play(openEdits(saved()), type("B"), read(epoch2), begin("h1"), read(epoch3), meet("h1", epoch2));
  expect([canSubmit(outrun), canAutosave(outrun)]).toEqual([false, false]);
  expect(outrun.current).toEqual(saved());

  const again = play(outrun, begin("h2"), meet("h2", epoch3));
  expect(again.current).toEqual(saved(epoch3));
  expect(canSubmit(again)).toBe(true);
});

test("a handshake older than a read of the same epoch allows no send", () => {
  const newer = { restoreEpoch: "2", draftId: "d50", visibleSeq: "100", values: withText("Z") };
  const older = { restoreEpoch: "2", visibleSeq: "9" };
  const stopped = play(openEdits(saved()), type("B"), read({ restoreEpoch: "2", visibleSeq: "8" }), begin("h1"));
  const outrun = play(stopped, read(newer), meet("h1", older));
  expect(canSubmit(outrun)).toBe(false);
  expect(play(outrun, begin("h2"), meet("h2", older)).current).toEqual(saved());
  expect(play(outrun, begin("h2"), meet("h2", newer)).current).toEqual(saved(newer));
});

const epoch2 = { restoreEpoch: "2", visibleSeq: "7" };
const epoch3 = { restoreEpoch: "3", visibleSeq: "8" };
const begunTwice = () => play(openEdits(saved()), type("B"), read(epoch2), begin("h1"), begin("h2"));
const refusal: Event = { type: "refused", requestId: "r1", generation: 1, current: saved(epoch3) };

test.each([
  ["another epoch before the handshake ends", play(begunTwice(), meet("h1", epoch3), meet("h2", epoch2)), {}],
  ["another epoch after the handshake ended", play(begunTwice(), meet("h2", epoch2), meet("h1", epoch3)), epoch2],
  [
    "a newer draft before the handshake ends",
    play(begunTwice(), meet("h1", { ...epoch2, visibleSeq: "100" }), meet("h2", { ...epoch2, visibleSeq: "9" })),
    {},
  ],
  [
    "another epoch in the refusal of a save given up",
    play(sentB(), read(epoch2), begin("h1"), meet("h1", epoch2), refusal),
    epoch2,
  ],
])("an answer that is not awaited stops every send by showing %s", (_, stopped, current) => {
  expect(canSubmit(stopped)).toBe(false);
  expect(stopped.current).toEqual(saved(current));
  expect(stopped.refused).toBeUndefined();
});

test("a handshake during which the epoch being left was read again allows no send", () => {
  const stopped = play(openEdits(saved()), type("B"), read(epoch2), begin("h1"), read({}), meet("h1", epoch2));
  expect(canSubmit(stopped)).toBe(false);
});

test("a save accepted before a restore leaves what was typed dirty, whenever its answer comes", () => {
  const restored = { restoreEpoch: "2", visibleSeq: "7" };
  const stopped = play(sentB(), read(restored));
  for (const events of [
    [savedB, begin("h1"), meet("h1", restored)],
    [begin("h1"), savedB, meet("h1", restored)],
    [begin("h1"), meet("h1", restored), savedB],
  ]) {
    const after = play(stopped, ...events);
    expect(after.mine.values).toEqual(withText("B"));
    expect(after).toMatchObject({ sent: undefined, current: restored });
    expect(isDirty(after)).toBe(true);
  }
});

test("a save accepted in another epoch settles nothing and asks for a handshake", () => {
  const elsewhere: Event = {
    type: "saved",
    requestId: "r1",
    generation: 1,
    accepted: { ...draftB, restoreEpoch: "2" },
  };
  const stopped = play(sentB(), elsewhere);
  expect(stopped).toMatchObject({ original: saved(), sent: { requestId: "r1" } });
  expect([isDirty(stopped), stopped.handshake !== undefined]).toEqual([true, true]);
});

test("a handshake that finds the epoch already followed keeps the save without an answer and the newer draft", () => {
  const late = read({ restoreEpoch: "0", visibleSeq: "90" });
  const stopped = play(sentB(), read({ liveId: "a41", visibleSeq: "43" }), late, begin("h1"));
  const resumed = play(stopped, meet("h1", {}));
  expect(resumed.sent).toEqual(stopped.sent);
  expect(resumed.current).toEqual(saved({ liveId: "a41", visibleSeq: "43" }));
  expect(resumed.handshake).toBeUndefined();
});

test("a draft restored to other values is in conflict with what was typed", () => {
  const restored = saved({ installationId: "i2", draftId: "d30", visibleSeq: "3", values: withText("Z") });
  const met = play(
    openEdits(saved()),
    type("B"),
    { type: "read", read: restored },
    { type: "handshakeBegan", requestId: "h1" },
    { type: "handshakeRead", requestId: "h1", read: restored },
  );
  expect(met).toMatchObject({ original: saved(), mine: { values: withText("B") }, current: restored });
  expect([inConflict(met), canSubmit(met)]).toEqual([true, false]);
});

test("a draft saved elsewhere leaves the original, what was typed and the current one in view", () => {
  const theirs = saved({ draftId: "d43", visibleSeq: "43", values: withText("Z") });
  const refused: Event = { type: "refused", requestId: "r1", generation: 1, current: theirs };
  const lost = play(sentB(), refused);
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

test("another live version leaves what was typed ready to send", () => {
  const published = play(openEdits(saved()), type("B"), read({ liveId: "a41", visibleSeq: "42" }));
  expect(published.mine.values).toEqual(withText("B"));
  expect(published.original.liveId).toBe("a41");
  expect(canAutosave(published)).toBe(true);
});

test("a refused text is kept, and sent again only when asked for or edited", () => {
  const invalid = play(openEdits(saved()), { type: "edited", changes: { inputSchema: "type: [\r\n" } }, submit("r1"));
  const refused = play(invalid, { type: "refused", requestId: "r1", generation: 1 });
  expect(refused.mine.values).toEqual({ ...fields, inputSchema: "type: [\r\n" });
  expect([canAutosave(refused), canSubmit(refused)]).toEqual([false, true]);
  expect(canAutosave(play(refused, type("B")))).toBe(true);
});
