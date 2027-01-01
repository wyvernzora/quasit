import { expect, test } from "vitest";

import { type Offered, taskOffered } from "../../../src/task/grant-tool/offered.js";
import { stillPicked } from "../../../src/task/grant-tool/picks.js";
import { savedTask } from "../../support/saved-draft.js";

const [a, b, c] = ["ops/a", "ops/b", "ops/c"].map(name => taskOffered(savedTask({ taskId: name, name }))) as [
  Offered,
  Offered,
  Offered,
];

test("a pick that goes off or is offered no more stays dropped when it comes back, the others keeping their order", () => {
  const all = [a, b, c];
  const picks = [c.id, b.id, a.id];
  const left = stillPicked(picks, [a, { ...b, off: "Would call itself" }, c]);
  expect(left).toEqual([c.id, a.id]);
  expect(stillPicked(left, all)).toEqual([c.id, a.id]);
  expect(stillPicked(stillPicked(picks, [a, b]), all)).toEqual([b.id, a.id]);
});
