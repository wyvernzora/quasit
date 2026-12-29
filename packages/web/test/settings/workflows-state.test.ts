import { expect, test } from "vitest";

import { ApiError } from "../../src/api/client.js";
import type { SettingsAnswer } from "../../src/settings/document.js";
import { mayRead, read, reading, rereads, writing } from "../../src/settings/workflows-state.js";
import { settingsOf } from "../support/settings.js";

const at = (version: number, enabled: boolean): SettingsAnswer => ({
  version,
  settings: settingsOf({
    workflows: [{ id: "w-1", name: "a", task: "t", trigger: { source: "s", every: 1 }, enabled }],
  }),
  problems: [],
});

const shown = { answer: at(3, false) };

test("a conflict, or a write the server did not answer, asks for the document to be read again", () => {
  expect(rereads({ answer: at(4, true) })).toBe(false);
  expect(rereads({ error: new ApiError(409, "conflict", undefined) })).toBe(true);
  expect(rereads({ error: new ApiError(400, "invalid", "m") })).toBe(false);
  expect(rereads({ error: new ApiError(503, "unavailable", undefined) })).toBe(false);
  expect(rereads({ error: new DOMException("The operation timed out.", "TimeoutError") })).toBe(true);
  expect(rereads({ error: new TypeError("Failed to fetch") })).toBe(true);
});

test("the read after a write with no answer settles the store as any read does, failed or not", () => {
  const during = { answer: at(3, false), busy: "reading" as const };
  expect(read(during, { answer: at(4, true) })).toEqual({ answer: at(4, true) });
  expect(read(during, { error: "unavailable" })).toEqual({ answer: at(3, false), error: "unavailable" });
  expect(mayRead(read(during, { error: "unavailable" }))).toBe(true);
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
