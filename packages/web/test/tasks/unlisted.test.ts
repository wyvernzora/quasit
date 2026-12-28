import { expect, test } from "vitest";

import { unlistedChip, unlistedText } from "../../src/tasks/unlisted.js";

test("a mounted task keeps its chip, and each reason has a chip of its own", () => {
  expect(unlistedChip("mounted")).toBe("Files from a mount");
  expect(unlistedChip("cases")).toBe("In a cases directory");
  expect(unlistedChip("long")).toBe("Path too long");
});

test("each reason says why the task's files and history are not shown", () => {
  expect(unlistedText("mounted")).toBe("This task comes from a mount, so its files and history are not shown here.");
  expect(unlistedText("cases")).toBe(
    "This task is in a directory named cases, so its files and history are not shown here.",
  );
  expect(unlistedText("long")).toBe(
    "This task's path is too long for an overlay to name, so its files and history are not shown here.",
  );
});
