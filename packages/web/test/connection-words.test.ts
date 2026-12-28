import { expect, test } from "vitest";

import type { ConnectionState } from "../src/connection-state.js";
import { addedText, listedText, savedText, secretText } from "../src/connection-words.js";

const broken = (code: string, message = "The name is taken by the task tickets."): ConnectionState => ({
  state: "broken",
  reason: "Reason of " + code,
  problem: { path: "/settings/connections/c", code, message },
});
const notAnswering: ConnectionState = { state: "broken", reason: "Not answering" };

test("the toasts say what was added, listed, saved and deleted", () => {
  expect(addedText("tickets")).toBe(
    "Added tickets. Checking it and listing its tools. Applied at once; nothing to publish.",
  );
  expect(listedText("tickets", { state: "working" }, 5)).toBe(
    "tickets works: 5 tools listed. Grant one to a task in a draft to use it.",
  );
  expect(listedText("tickets", { state: "working" }, 1)).toBe(
    "tickets works: 1 tool listed. Grant one to a task in a draft to use it.",
  );
  expect(listedText("tickets", notAnswering, 0)).toBe("tickets was added but did not answer.");
  expect(listedText("tickets", broken("secret_missing"), 0)).toBe(
    "tickets was added but did not answer: Reason of secret_missing.",
  );
  expect(savedText("tickets")).toBe("Saved tickets. Applied at once.");
});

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
