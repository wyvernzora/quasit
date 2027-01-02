import type { ToldRun } from "@quasit/api/internal";

import { counted } from "../../../draft/words.js";
import { brief } from "../../../trace/call-facts.js";
import { pathCeiling } from "../call-paths.js";

import { type Ending, notTold, type Side, sideOf } from "./calls.js";
import { changedValues, valueText } from "./values.js";

/** An input value or a call of two tests: what each has, and the mark unless both are told to have the same. */
export interface CompareRow {
  readonly label: string;
  readonly one: string;
  readonly other: string;
  readonly mark?: "differs" | "not told" | undefined;
}

function inputRows({ input: one }: Side, { input: other }: Side): CompareRow[] {
  if (one === undefined || other === undefined) {
    const textOf = (input: unknown) => brief(input) || notTold.text;
    return [{ label: "Input", one: textOf(one), other: textOf(other), mark: "not told" }];
  }
  return changedValues(one, other).map(value => ({
    ...{ label: "Input " + value.path, one: valueText(value.one), other: valueText(value.other), mark: "differs" },
  }));
}

/** Two ends differ in anything that is known of both, and are the same only if all is known. */
function markOf({ end: one }: Ending, { end: other }: Ending) {
  const places = [...(one.length > other.length ? one : other).keys()];
  if (places.some(at => one[at] !== undefined && other[at] !== undefined && one[at] !== other[at])) {
    return "differs";
  }
  return places.some(at => one[at] === undefined || other[at] === undefined) ? "not told" : undefined;
}

/** Two ends side by side, by the first value that differs where the outputs read alike in brief. */
function endingRow(label: string, one: Ending, other: Ending): CompareRow {
  const mark = markOf(one, other);
  const [value] = mark === "differs" && one.text === other.text ? changedValues(one.output, other.output) : [];
  const textOf = (ending: Ending, its: unknown) => (value ? value.path + ": " + valueText(its) : ending.text);
  return { label, one: textOf(one, value?.one), other: textOf(other, value?.other), mark };
}

/** A row for each call that either test made, the run's own first. */
function callRows(one: Side, other: Side) {
  const ofOne = new Map(one.calls.map(call => [call.place, call]));
  const ofOther = new Map(other.calls.map(call => [call.place, call]));
  return [...new Map([...ofOne, ...ofOther]).keys()].map(place => {
    const inOne = ofOne.get(place);
    const inOther = ofOther.get(place);
    const label = (inOne ?? inOther)?.label ?? "";
    return endingRow(label, inOne?.ending ?? one.lacking, inOther?.ending ?? other.lacking);
  });
}

function inputSummary(input: CompareRow | undefined) {
  if (input?.mark === "not told") {
    return "It is not told whether the input is the same.";
  }
  return input ? "Only " + input.label.replace("Input ", "") + " changed in the input." : "Same input.";
}

function callSummary(calls: readonly CompareRow[]) {
  const differing = calls.filter(({ mark }) => mark === "differs").length;
  return differing === 0 ? [] : [counted(differing, "call") + (differing === 1 ? " differs." : " differ.")];
}

function resultSummary(result: CompareRow | undefined) {
  if (result?.mark === "not told") {
    return "It is not told whether the result is the same.";
  }
  return result?.mark
    ? `The result changed: ${result.one} → ${result.other.replace(/\.$/, "")}.`
    : "The result is the same.";
}

function summaryOf(inputs: readonly CompareRow[], calls: readonly CompareRow[]) {
  const [input, ...moreInputs] = inputs;
  if (moreInputs.length > 0) {
    return String(inputs.length) + " input values changed, so this can’t show which one mattered.";
  }
  if ([...inputs, ...calls].every(({ mark }) => mark === undefined)) {
    return "Same input. Nothing changed.";
  }
  const ofCalls = input ? [] : callSummary(calls.slice(1));
  return [inputSummary(input), ...ofCalls, resultSummary(calls[0])].join(" ");
}

/** Two tests that have ended side by side: each input value that differs, and each call by its targets and position. */
export function compareTests(one: ToldRun, other: ToldRun) {
  const ofOne = sideOf(one);
  const ofOther = sideOf(other);
  const inputs = inputRows(ofOne, ofOther);
  const calls = callRows(ofOne, ofOther);
  const rows = [...inputs, ...calls];
  return { rows: rows.slice(0, pathCeiling), isCut: rows.length > pathCeiling, summary: summaryOf(inputs, calls) };
}
