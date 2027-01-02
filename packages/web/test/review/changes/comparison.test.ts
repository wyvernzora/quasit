import { EditorView } from "codemirror";
import { expect, test } from "vitest";

import { comparedState } from "../../../src/review/changes/comparison.js";
import { changedLines } from "../../support/comparison.js";

const lines = Array.from({ length: 300 }, (_, index) => `const line${String(index + 1)} = ${String(index + 1)};`);
const compared = (before: string, after: string) =>
  changedLines(comparedState({ before, after, path: "task.ts", label: "Code" }));

test("finds the three lines that change in 300, and nothing where only the line ends differ", () => {
  const after = lines.with(9, "one();").with(149, "two();").toSpliced(289, 1);
  expect(compared(lines.join("\n"), after.join("\n"))).toEqual([
    ...["-const line10 = 10;", "+one();", "-const line150 = 150;", "+two();", "-const line290 = 290;"],
  ]);
  expect(compared(lines.join("\r\n"), lines.join("\n"))).toEqual([]);
});

test("finds ten lines that change in a long code, and nothing more", () => {
  const long = Array.from(
    { length: 1_000 },
    (_, index) => `const value${String(index)} = read(${String(index * 7919)});`,
  );
  const after = long.map((line, index) => (index % 100 === 50 ? `write("${String(index * 31)}", other);` : line));
  expect(compared(long.join("\n"), after.join("\n"))).toHaveLength(20);
});

test.each([
  [10, 0],
  [12, 1],
])("of %i lines, the first of which goes, it folds %i stretches", (count, folded) => {
  const [first = "", ...rest] = lines.slice(0, count + 1);
  const before = [first, ...rest].join("\n");
  const state = comparedState({ before, after: rest.join("\n"), path: "task.ts", label: "Code" });
  const sets = state.facet(EditorView.decorations).filter(set => typeof set !== "function");
  const found = sets.flatMap(set => {
    const stretches: number[] = [];
    set.between(0, state.doc.length, (from, to, { spec }) => {
      if (to > from && (spec as { widget?: unknown }).widget) {
        stretches.push(from);
      }
    });
    return stretches;
  });
  expect(found).toHaveLength(folded);
});
