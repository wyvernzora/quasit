import { expect, test } from "vitest";

import { ApiError } from "../src/api.js";
import type { SettingsAnswer } from "../src/settings.js";
import { mayRead, read, reading, rereads, writing } from "../src/workflows-state.js";

const at = (version: number, enabled: boolean): SettingsAnswer => ({
  version,
  settings: { workflows: [{ id: "w-1", name: "a", task: "t", trigger: { source: "s", every: 1 }, enabled }] },
  problems: [],
});

const shown = { answer: at(3, false) };

test("only a conflict asks for the document to be read again", () => {
  expect(rereads({ answer: at(4, true) })).toBe(false);
  expect(rereads({ error: new ApiError(409, "conflict", undefined) })).toBe(true);
  expect(rereads({ error: new ApiError(400, "invalid", "m") })).toBe(false);
});

test("a request in flight marks the store busy, and a read settles on its document or its failure", () => {
  expect(writing(shown)).toEqual({ ...shown, busy: "writing" });
  expect(reading({ ...shown, error: "e" })).toEqual({ ...shown, busy: "reading" });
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
