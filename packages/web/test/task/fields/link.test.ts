import { expect, test } from "vitest";

import { linkOptions, selectTarget, type TaskLink } from "../../../src/task/fields/link.js";

const link: TaskLink = { intent: "retained", targetId: "t1", name: "invoices" };
const recreated = { id: "t2", name: "invoices" };

test("a link keeps its target when another task takes the name, until the user chooses that one", () => {
  const targets = [{ id: "t1", name: "bills" }, recreated];
  expect(linkOptions(link, targets)).toEqual({ options: targets, error: undefined });
  expect(selectTarget(targets, "t2")).toEqual({ intent: "selected", targetId: "t2", name: "invoices" });
});

test("a link to a task that is gone stays, apart from its namesake", () => {
  expect(linkOptions(link, [recreated])).toEqual({
    options: [{ id: "t1", name: "invoices (gone)" }, recreated],
    error: "The task invoices no longer exists.",
  });
  expect(selectTarget([recreated], "t1")).toBeUndefined();
  expect(selectTarget([recreated], "invoices")).toBeUndefined();
});
