import { expect } from "vitest";

import type { JournalStep, JsonObject } from "@quasit/core";

import { chargesOf, type JournalRecord } from "../support/journal.js";

/**
 * A call that a task makes. A list of them has every call of the run but the root's, in the order in which the task's
 * code made them. Each is of a host tool, since a call of a task is closed and has no result, and none was refused
 * before it ran, since a refused call records no input. Where answers or charges are compared each succeeded, since a
 * failed or cancelled call is charged otherwise.
 */
interface ExpectedCall {
  readonly path: string;
  readonly input: JsonObject;
  readonly answer: JsonObject;
}

const byPath = (one: string, other: string) => one.localeCompare(other, "en", { numeric: true });
const bytesOf = (value: JsonObject) => Buffer.byteLength(JSON.stringify(value));

/** How each call of a host tool ended and what it was charged, by its path, whichever ended first. */
export const chargesByPath = (records: readonly JournalRecord[]) =>
  chargesOf(records).toSorted((one, other) => byPath(one.path, other.path));

/** The root's open and its entry come before every call. */
const firstCallPosition = 2;

const rootStep = (kind: string, position: number) => ({ position, kind, path: "0" });

/**
 * The journal is the root's open and entry, then the calls in the order in which they were made, each its open and then
 * its result, then the root's close, with no position left out or taken by anything else.
 */
export function expectIssueOrder(records: readonly JournalRecord[], calls: readonly ExpectedCall[]) {
  const steps = records
    .map(({ position, name }) => ({ position, step: JSON.parse(name) as JournalStep }))
    .map(({ position, step: { kind, path, subject } }) => ({
      position,
      kind,
      path,
      ...(path.includes("/") && { input: subject.input }),
    }))
    .toSorted((one, other) => one.position - other.position);
  const ofCalls = calls.flatMap(({ path, input }, index) =>
    ["open", "result"].map((kind, half) => ({ position: firstCallPosition + 2 * index + half, kind, path, input })),
  );
  const close = rootStep("close", firstCallPosition + ofCalls.length);
  expect(steps).toEqual([rootStep("open", 0), rootStep("enter", 1), ...ofCalls, close]);
}

/** `answers` has what each call's own promise resolved with, at the place of that call, whichever came first. */
export function expectOwnAnswers(answers: readonly JsonObject[], calls: readonly ExpectedCall[]) {
  expect(answers).toEqual(calls.map(({ answer }) => answer));
}

/** `entered` has a path for each time that a host tool was really entered, in any order. `paths` is in path order. */
export function expectEntries(entered: readonly string[], paths: readonly string[]) {
  expect(entered.toSorted(byPath)).toEqual(paths);
}

/**
 * Each call is charged once: in the journal under its path, and in `spent`, what the task saw its budget lose over all
 * of its calls. That total shows which bytes were charged if each input and answer is over three times the size of
 * all smaller ones together, and none is charged more than three times. It never shows which call a tool call was
 * counted for.
 */
export function expectChargedOnce(
  records: readonly JournalRecord[],
  spent: { readonly bytes: number; readonly toolCalls: number },
  calls: readonly ExpectedCall[],
) {
  const charged = chargesByPath(records).map(({ path, chargedBytes }) => ({ path, chargedBytes }));
  expect(charged).toEqual(calls.map(({ path, answer }) => ({ path, chargedBytes: bytesOf(answer) })));
  const bytes = calls.reduce((sum, { input, answer }) => sum + bytesOf(input) + bytesOf(answer), 0);
  expect(spent).toEqual({ bytes, toolCalls: calls.length });
}
