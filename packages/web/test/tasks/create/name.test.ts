import { expect, test } from "vitest";

import { nameError } from "../../../src/tasks/create/name.js";

const error = (name: string, set = "ops") => nameError(name, set, [{ name: "ops/digest" }]);

test("a name is asked for, and one that is not a segment of a task's name is refused", () => {
  const rule = "Use letters, digits, hyphens, underscores and dots, not starting with a dot.";
  expect(error("")).toBe("Enter a name.");
  expect(["a/b", ".hidden", "two words", "é", "a\n"].map(name => error(name))).toEqual(Array(5).fill(rule));
  expect(["a", "Digest_2", "-x", "0.v1", "a".repeat(200)].map(name => error(name))).toEqual(Array(5).fill(undefined));
  expect(error("a".repeat(201))).toBe("The name is too long. Use at most 200 characters.");
});

test("a name is taken by a task of its set alone, in capitals too", () => {
  expect(error("digest")).toBe("A task named digest already exists.");
  expect(error("Digest", "Ops")).toBe("A task named Digest already exists.");
  expect([error("digest", ""), error("digest", "reporting")]).toEqual([undefined, undefined]);
});
