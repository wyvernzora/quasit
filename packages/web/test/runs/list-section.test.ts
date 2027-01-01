import { expect, test } from "vitest";

import { Field } from "../../src/runs/filter-field.js";
import { RunListSection } from "../../src/runs/list-section.js";
import type { RunList } from "../../src/runs/use-list.js";
import { markup, textOf } from "../support/markup.js";

test("a list that found nothing yet says that older runs were not looked at", () => {
  const given = { runs: [], error: undefined, next: "1", isLooking: false, more: () => undefined };
  const shown = (list: Partial<RunList>) => textOf(markup(RunListSection, { list: { ...given, ...list } }));
  const unread = shown({});
  expect(unread).toMatch(/None of the newest runs match.*Show older runs.*Runs older than these were not looked at\./s);
  expect(shown({ isLooking: true })).toContain("Looking at older runs…");
  const all = shown({ next: undefined });
  expect(all).toContain("No runs match these filters");
  expect(all).not.toContain("older");
});

test("a filter keeps the name that it was given where that is no choice any more", () => {
  const given = { label: "Task", name: "task", onChange: () => undefined };
  const options = [["any", "Any"] as const, ["a", "a"] as const];
  const chosen = (value: string) =>
    markup(Field, { ...given, options, value }).match(/<option[^>]*selected[^>]*>[^<]*/g);
  expect(chosen("a")).toEqual(['<option value="a" selected="">a']);
  expect(chosen("gone")).toEqual(['<option value="gone" selected="">gone']);
});
