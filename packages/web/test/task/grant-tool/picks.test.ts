import { expect, test } from "vitest";

import { type Offered, taskOffered } from "../../../src/task/grant-tool/offered.js";
import { stillPicked } from "../../../src/task/grant-tool/picks.js";
import { taskAt } from "../../support/fake-tasks.js";

const [a, b, c] = ["ops/a", "ops/b", "ops/c"].map(name => taskOffered(taskAt("tasks/" + name))) as [
  Offered,
  Offered,
  Offered,
];

test("a pick that goes off or is offered no more stays dropped when it comes back, the others keeping their order", () => {
  const all = [a, b, c];
  const picks = ["ops/c", "ops/b", "ops/a"];
  const left = stillPicked(picks, [a, { ...b, off: "Would call itself" }, c]);
  expect(left).toEqual(["ops/c", "ops/a"]);
  expect(stillPicked(left, all)).toEqual(["ops/c", "ops/a"]);
  expect(stillPicked(stillPicked(picks, [a, b]), all)).toEqual(["ops/b", "ops/a"]);
});

test("the list stays the same one while every pick can be granted, so that keeping it changes nothing", () => {
  const picks = ["ops/b", "ops/a"];
  expect(stillPicked(picks, [a, b, c])).toBe(picks);
});
