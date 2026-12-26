import { expect, test } from "vitest";

import { ApiError } from "../src/api.js";
import type { SettingsAnswer } from "../src/settings.js";
import {
  changedNotice,
  mayRead,
  read,
  reading,
  rereadingNotice,
  rereads,
  writing,
  written,
} from "../src/workflows-state.js";

const at = (version: number, enabled: boolean): SettingsAnswer => ({
  version,
  settings: { workflows: [{ id: "w-1", name: "a", task: "t", trigger: { source: "s", every: 1 }, enabled }] },
  problems: [],
});

const shown = { answer: at(3, false) };

test("a stored switch shows the answer's document, version and problems", () => {
  const stored = { ...at(4, true), problems: [{ path: "/settings/connections/c/auth", code: "c", message: "m" }] };
  const outcome = { answer: stored };
  expect(written(writing(shown), "w-1", outcome)).toEqual({ answer: stored });
  expect(rereads(outcome)).toBe(false);
});

test("a conflict keeps the document until it is read again once, and says the switch was not applied", () => {
  const outcome = { error: new ApiError(409, "conflict", undefined) };
  const after = written(writing(shown), "w-1", outcome);
  expect(after).toEqual({ answer: shown.answer, busy: "reading", notice: rereadingNotice });
  expect(rereads(outcome)).toBe(true);
  expect(read(after, { answer: at(5, true) })).toEqual({ answer: at(5, true), notice: changedNotice });
});

test("a refusal leaves the switch as the server holds it and puts the server's message on the row", () => {
  const message = "Unknown task at /settings/workflows/0/task";
  const outcome = { error: new ApiError(400, "invalid", message) };
  const after = written(writing(shown), "w-1", outcome);
  expect(after).toEqual({ answer: shown.answer, refused: { id: "w-1", message: "invalid: " + message } });
  expect(rereads(outcome)).toBe(false);
  const closed = written(writing(shown), "w-1", { error: new ApiError(503, "closed", undefined) });
  expect(closed).toEqual({ answer: shown.answer, refused: { id: "w-1", message: "closed" } });
});

test("a request in flight marks the view busy, and a reload drops what the last switch said", () => {
  expect(writing({ ...shown, refused: { id: "w-1", message: "m" } })).toEqual({ ...shown, busy: "writing" });
  expect(reading({ ...shown, notice: changedNotice, error: "e" })).toEqual({ ...shown, busy: "reading" });
  expect(read(reading(shown), { error: "unavailable" })).toEqual({ ...shown, error: "unavailable" });
  expect(read({ busy: "reading", error: "unavailable" }, { answer: at(1, true) })).toEqual({ answer: at(1, true) });
});

test("a reopen during a write starts no read and keeps the write's busy state", () => {
  const during = writing(shown);
  expect(reading(during)).toBe(during);
  expect(mayRead(during)).toBe(false);
});

test("a reopen during a read starts no second read", () => {
  const during = reading(shown);
  expect(reading(during)).toBe(during);
  expect(mayRead(during)).toBe(false);
  expect(mayRead(shown)).toBe(true);
});

test("a refused write keeps the document current when it settles, not the one shown at the click", () => {
  const newer = { answer: at(5, true), busy: "writing" } as const;
  const after = written(newer, "w-1", { error: new ApiError(400, "invalid", "m") });
  expect(after.answer).toBe(newer.answer);
});

test("after a conflict, the notice says the document is current only once it was read again", () => {
  const conflict = written(writing(shown), "w-1", { error: new ApiError(409, "conflict", undefined) });
  expect(conflict.notice).toBe("The settings changed elsewhere, so the switch was not applied. Reading them again.");
  const failed = read(conflict, { error: "unavailable" });
  expect(failed).toEqual({
    answer: shown.answer,
    error: "unavailable",
    notice: "The settings changed elsewhere, so the switch was not applied, and they could not be read again.",
  });
  expect(read(conflict, { answer: at(5, true) }).notice).toBe(
    "The settings changed elsewhere, so the switch was not applied. This is what they are now.",
  );
});
