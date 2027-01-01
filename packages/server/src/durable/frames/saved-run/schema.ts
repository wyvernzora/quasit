import type { SavedModelGrant } from "../../../saved/admit/asked.js";
import { closed, json, listOf, type Schema, tagged, text } from "../parts.js";
import { toolList } from "../terms.js";
import { ceiling, exactName, maxModelGrants } from "../test-rules.js";

import type { HeldAuthority, RunClaim, SavedRunBody, SavedTestRules } from "./body.js";
import { id, orNull, selectors, target } from "./selectors.js";

const authority = closed({
  kind: { enum: ["connection", "grant"] },
  subjectId: text,
  generation: { type: "string", pattern: "^[1-9][0-9]{0,18}$" },
} satisfies Record<keyof HeldAuthority, Schema>);

const claim = closed({
  key: { ...text, minLength: 1, maxLength: 512 },
  id,
  expiresAt: { type: "number" },
} satisfies Record<keyof RunClaim, Schema>);

const start = tagged("kind", [
  closed({ kind: { enum: ["request", "failure", "test"] } }),
  closed({ kind: { const: "schedule" }, at: { type: "integer" } }),
  closed({ kind: { const: "poll" }, claims: listOf(claim, "key") }),
]);

const answer = tagged("kind", [
  closed({ target, kind: { const: "recorded" }, input: json, output: json }),
  closed({ target, kind: { const: "mock" }, output: json }),
]);

/** For one target at most one answer to any input, and at most one recorded for the very same input. */
export const answers = listOf(answer, "target/kind", "target/id", "target/tool", "kind", "input");

/** Postgres stores no NUL, and what a grant has spent is counted by its names. */
const grantName = { ...exactName, pattern: "^[^*\\u0000]+$" };

export const modelGrant = closed({
  ...{ taskId: id, version: id, provider: grantName, model: grantName },
  ...{ maxRequests: ceiling, maxTokens: ceiling },
} satisfies Record<keyof SavedModelGrant, Schema>);

const test = closed({
  answers: orNull(answers),
  modelGrants: { type: "array", maxItems: maxModelGrants, items: modelGrant },
} satisfies Record<keyof SavedTestRules, Schema>);

/** What the argument of a run of saved tasks holds, by the schema of the limits that every run has. */
export const savedRun = (limits: Schema) => ({
  ...closed({
    selectors,
    authorities: { type: "array", items: authority, heldInOrder: true },
    workflow: orNull(id),
    start,
    input: orNull(json),
    limits,
    tools: toolList,
    test: orNull(test),
  } satisfies Record<keyof SavedRunBody, Schema>),
  agreeing: true,
});
