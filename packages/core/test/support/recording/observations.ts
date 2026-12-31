import type { JournalStep } from "@quasit/core";

import type { JournalRecord } from "../journal.js";

const observed = ({ position, name, body }: JournalRecord) => ({
  position,
  step: JSON.parse(name) as JournalStep,
  body: JSON.parse(body) as unknown,
});

/** The first call of `target` that was recorded, and the end recorded for that same invocation. */
export function callOf(records: readonly JournalRecord[], target: string) {
  const observations = records.map(observed);
  const issue = observations.find(({ step }) => step.kind === "open" && step.subject.target === target);
  const answer = observations.find(
    ({ step }) => ["result", "close"].includes(step.kind) && step.path === issue?.step.path,
  );
  return { issue, answer };
}

/** The positions whose name or body has `text`. A failed assertion on them does not print it. */
export const positionsWith = (records: readonly JournalRecord[], text: string) =>
  records.filter(({ name, body }) => name.includes(text) || body.includes(text)).map(({ position }) => position);
