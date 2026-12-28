import { expect, test } from "vitest";

import { secretText } from "../src/connection-words.js";

test("a secret reads Set in the list, set when in the details and the drawer, and in amber why it is not", () => {
  const now = new Date(2026, 11, 27, 18, 0).getTime();
  const set = { state: "set", updatedAt: new Date(2026, 11, 27, 9, 15).getTime() } as const;
  expect(secretText(set, now, "list")).toEqual({ text: "Set" });
  expect(secretText(set, now, "details").text).toMatch(/^Set today \d\d?:15/);
  expect(secretText(set, now, "drawer").text).toMatch(/^Set today .*\.$/);
  expect(secretText({ state: "missing" }, now, "list")).toEqual({ text: "Not set on the server", warn: true });
  expect(secretText({ state: "unreadable" }, now, "details")).toEqual({ text: "Cannot be read", warn: true });
  expect(secretText({ state: "missing" }, now, "drawer")).toEqual({ text: "Not set on the server.", warn: true });
  expect(secretText({ state: "unreadable" }, now, "drawer")).toEqual({
    text: "Cannot be read on the server. Set it again.",
    warn: true,
  });
});
