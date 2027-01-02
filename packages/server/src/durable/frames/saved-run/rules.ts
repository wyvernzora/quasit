import type { HeldAuthority, SavedRunBody, StartedBy } from "./body.js";
import { maxIdLength } from "./selectors.js";

const byBytes = (one: string, other: string) => Buffer.compare(Buffer.from(one), Buffer.from(other));

/** The order in which a run holds what it was given, by which two lists of the same accesses are equal. */
export const authorityOrder = (one: HeldAuthority, other: HeldAuthority) =>
  byBytes(one.kind, other.kind) || byBytes(one.subjectId, other.subjectId);

export const isId = (value: unknown) =>
  typeof value === "string" && value !== "" && !value.includes("\0") && Array.from(value).length <= maxIdLength;

/** The text of the ID of a connection and of one of its tools, or null for all of them, in the only way to write it. */
function isGrant(subjectId: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(subjectId);
  } catch {
    return false;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2 || JSON.stringify(parsed) !== subjectId) {
    return false;
  }
  const [connectionId, tool] = parsed as readonly unknown[];
  return isId(connectionId) && (tool === null || isId(tool));
}

/** The highest that Postgres counts in a `bigint`. */
const maxGeneration = 9_223_372_036_854_775_807n;

const isHeld = ({ kind, subjectId, generation }: HeldAuthority) =>
  (kind === "grant" ? isGrant(subjectId) : isId(subjectId)) && BigInt(generation) <= maxGeneration;

/** The keyword of a list of authorities, for Ajv: each is one that there can be, and each comes after the one before. */
export const heldInOrder = {
  keyword: "heldInOrder",
  type: "array",
  schemaType: "boolean",
  validate: (_: boolean, held: readonly HeldAuthority[]) =>
    held.every((one, index) => {
      const before = held[index - 1];
      return isHeld(one) && (!before || authorityOrder(before, one) < 0);
    }),
} as const;

interface Admitted {
  readonly origins: readonly SavedRunBody["selectors"]["origin"][];
  readonly basis: SavedRunBody["selectors"]["basis"]["kind"];
  /** Whether it is the action of an automation. Left out where it can be either. */
  readonly ofAutomation?: boolean;
}

const admittedAs: Readonly<Record<StartedBy["kind"], Admitted>> = {
  request: { origins: ["request"], basis: "live" },
  schedule: { origins: ["trigger"], basis: "live", ofAutomation: true },
  poll: { origins: ["trigger", "request"], basis: "live", ofAutomation: true },
  failure: { origins: ["failure"], basis: "live", ofAutomation: false },
  test: { origins: ["request"], basis: "test", ofAutomation: false },
};

function isStartedAs({ start, selectors, workflow }: SavedRunBody) {
  const { origins, basis, ofAutomation = workflow !== null } = admittedAs[start.kind];
  return origins.includes(selectors.origin) && selectors.basis.kind === basis && (workflow !== null) === ofAutomation;
}

/** A saved case has its own input and answers, and every other run is given them. */
function isGivenInput({ selectors: { basis }, input, test }: SavedRunBody) {
  const hasOwn = basis.kind === "test" && basis.case !== null;
  return (input === null) === hasOwn && (test === null || (test.answers === null) === hasOwn);
}

/** The keyword of the whole body, for Ajv: what one member says agrees with what the others do. */
export const agreeing = {
  keyword: "agreeing",
  type: "object",
  schemaType: "boolean",
  validate: (_: boolean, body: SavedRunBody) =>
    isStartedAs(body) && (body.test !== null) === (body.selectors.basis.kind === "test") && isGivenInput(body),
} as const;
