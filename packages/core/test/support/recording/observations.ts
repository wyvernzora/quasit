import type { JournalStep, Recorded } from "@quasit/core";

import type { JournalRecord } from "../journal.js";

/** What is recorded to have ended a call. Only a host tool's has the bytes that its answer was charged. */
type Ending = Recorded<"close"> & { readonly chargedBytes?: number };

const stepOf = ({ position, name }: JournalRecord) => ({ position, step: JSON.parse(name) as JournalStep });
const issueOf = (record: JournalRecord) => ({
  ...stepOf(record),
  body: JSON.parse(record.body) as Recorded<"open">,
});
const answerOf = (record: JournalRecord) => ({ ...stepOf(record), body: JSON.parse(record.body) as Ending });

/**
 * The calls that were recorded, of `target` alone if it is given, in the order of their issue, each with the end
 * recorded for that same invocation. A call without an `answer` was still unfinished.
 */
export function callsOf(records: readonly JournalRecord[], target?: string) {
  const answers = records.map(answerOf).filter(({ step: { kind } }) => kind === "result" || kind === "close");
  return records
    .map(issueOf)
    .filter(({ step }) => step.kind === "open" && (target === undefined || step.subject.target === target))
    .toSorted((one, other) => one.position - other.position)
    .map(issue => ({ issue, answer: answers.find(({ step }) => step.path === issue.step.path) }));
}

/** The first call of `target` that was recorded, and the end recorded for that same invocation. */
export function callOf(records: readonly JournalRecord[], target: string) {
  const [first] = callsOf(records, target);
  return { issue: first?.issue, answer: first?.answer };
}

/** The positions whose name or body has `text`. A failed assertion on them does not print it. */
export const positionsWith = (records: readonly JournalRecord[], text: string) =>
  records.filter(({ name, body }) => name.includes(text) || body.includes(text)).map(({ position }) => position);
