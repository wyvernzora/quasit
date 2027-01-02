import { getChunks, getOriginalDoc } from "@codemirror/merge";
import type { EditorState } from "@codemirror/state";
import { createElement } from "react";

/** The lines that the library found changed, those removed before those added in their place. */
export function changedLines(state: EditorState) {
  const original = getOriginalDoc(state);
  const linesOf = (sign: string, text: string) => (text === "" ? [] : text.split("\n").map(line => sign + line));
  return (getChunks(state)?.chunks ?? []).flatMap(({ fromA, endA, toA, fromB, endB, toB }) => [
    ...linesOf("-", fromA === toA ? "" : original.sliceString(fromA, endA)),
    ...linesOf("+", fromB === toB ? "" : state.doc.sliceString(fromB, endB)),
  ]);
}

/** The module of the comparison with its editor, which needs a browser, as the lines that it would mark. */
export const withoutEditor = (module: typeof import("../../src/review/changes/comparison.js")) => ({
  ...module,
  Comparison: (props: Parameters<typeof module.comparedState>[0]) =>
    createElement("pre", {}, changedLines(module.comparedState(props)).join("\n")),
});
