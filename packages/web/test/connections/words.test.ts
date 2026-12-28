import { expect, test } from "vitest";

import type { ConnectionState } from "../../src/connections/state.js";
import {
  addedText,
  boundText,
  brokenLines,
  checkedText,
  deletedText,
  listedText,
  savedText,
  secretText,
} from "../../src/connections/words.js";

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
  expect(deletedText("tickets")).toBe("Deleted connection tickets. Applied at once.");
});

test("a refused delete names the published tasks in alphabetical order, joined by commas", () => {
  expect(boundText("zendesk", ["triage"])).toBe(
    "zendesk can’t be deleted: published task triage calls its tools. Remove the grants in a draft and publish it first.",
  );
  expect(boundText("zendesk", ["nudge", "claim", "post"])).toBe(
    "zendesk can’t be deleted: published tasks claim, nudge, post call its tools. Remove the grants in a draft and publish it first.",
  );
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

test("the broken panel says why by cause, and Check again says it in its first line", () => {
  expect(brokenLines("pager", notAnswering, undefined)).toEqual([
    "The service does not answer",
    "The server asked pager for its tools and got no answer.",
  ]);
  expect(brokenLines("survey", broken("secret_missing"), "survey-token")).toEqual([
    "The secret is not set",
    "The server can’t reach this service: its secret survey-token is not set.",
  ]);
  expect(brokenLines("survey", broken("secret_unreadable"), "survey-token")).toEqual([
    "The secret cannot be read",
    "The server holds a value for survey-token that it cannot decrypt. Set it again.",
  ]);
  expect(brokenLines("tickets", broken("taken_by_task"), undefined)).toEqual([
    "The name is taken by the task tickets.",
    "",
  ]);
  expect(brokenLines("tickets", { state: "working" }, undefined)).toEqual(["", ""]);
  expect(checkedText("09:15", "pager", notAnswering, undefined)).toBe(
    "Checked again at 09:15: the service does not answer.",
  );
  expect(checkedText("09:15", "tickets", broken("taken_by_task"), undefined)).toBe(
    "Checked again at 09:15: the name is taken by the task tickets.",
  );
  expect(checkedText("09:15", "pager", { state: "working" }, undefined)).toBe("Checked again at 09:15: pager works.");
});
