import { expect, test } from "vitest";

import { grantsToast } from "../../../src/task/may-call/toast.js";

const restored = { text: "a", published: "a" };
const changed = { text: "b", published: "a" };

test("grants that are Published's again are told as such, and any other change in its own words", () => {
  expect(grantsToast([restored], "triage", "Changed.")).toBe("The grants of triage are as published again.");
  expect(grantsToast([changed], "triage", "Changed.")).toBe("Changed.");
  expect(grantsToast([{ text: "", published: undefined }], "triage", "Changed.")).toBe("Changed.");
});

test("of several files every one must be Published's again", () => {
  expect(grantsToast([restored, restored], "triage, digest", "Changed.")).toBe(
    "The grants of triage, digest are as published again.",
  );
  expect(grantsToast([restored, changed], "triage, digest", "Changed.")).toBe("Changed.");
});
