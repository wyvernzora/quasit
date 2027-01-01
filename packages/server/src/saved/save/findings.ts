import { type Json, matchedText } from "@quasit/core";

import { type AuthoredField, authoredFields, caseTextFields } from "../commands/bounds.js";
import type { ObjectId } from "../identity/ids.js";
import { targetTuple } from "../link/target.js";

import type { StoredCase, TaskFields } from "./authored.js";
import { objectDiagnostics, type SavedDiagnostic, textProblem } from "./diagnostic.js";

/** What is told of one member. The rest is counted: a case alone can have thousands. */
const maxDiagnostics = 20;

export interface Findings {
  readonly diagnostics: readonly SavedDiagnostic[];
  /** How many more there are. */
  readonly omitted: number;
}

/** The fields that were written since the version was read. No other is looked into, since to check a text takes long. */
type Written = ReadonlySet<string>;

const bounded = (found: readonly SavedDiagnostic[]): Findings => ({
  diagnostics: found.slice(0, maxDiagnostics),
  omitted: Math.max(0, found.length - maxDiagnostics),
});

/** The source is not among them: only its driver can tell what is wrong with it. */
const isChecked = (field: AuthoredField) => field !== "source";

export const taskFindings = (taskId: ObjectId, task: TaskFields, written: Written): Findings =>
  bounded(
    authoredFields
      .filter(field => isChecked(field) && written.has(field))
      .flatMap(name => textProblem(name, task[name]) ?? [])
      .map(({ field, ...problem }) => ({ subject: { kind: "task", taskId, field }, ...problem })),
  );

const targetFaults = {
  unresolved_target: "Nothing that this answers for has been found",
  repeated_mock: "An earlier fixture already answers every call of this target",
} as const;

const contradiction = {
  code: "contradictory_answer",
  message: "An earlier fixture has another answer to this input of this target",
} as const;

/** What is wrong with the target of each fixture. Two names of one target are still one target. */
function targetFaultsOf(fixtures: StoredCase["fixtures"]): readonly (keyof typeof targetFaults | undefined)[] {
  const mocked = new Set<string>();
  return fixtures.map(({ kind, link }) => {
    if (link.target.kind === "unresolved") {
      return "unresolved_target";
    }
    const identity = JSON.stringify(targetTuple(link.target));
    const isRepeated = kind === "mock" && mocked.has(identity);
    if (kind === "mock") {
      mocked.add(identity);
    }
    return isRepeated ? "repeated_mock" : undefined;
  });
}

type FixtureSubject = Omit<Extract<SavedDiagnostic["subject"], { field: "fixtures" }>, "part">;

const fixtureTextDiagnostics = (subject: FixtureSubject, one: StoredCase["fixtures"][number]) => [
  ...(one.kind === "recorded" ? objectDiagnostics({ ...subject, part: "inputText" }, one.inputText) : []),
  ...objectDiagnostics({ ...subject, part: "outputText" }, one.outputText),
];

/** Equal for two texts that a run of a saved case takes for the same. */
const exactText = (text: string) => matchedText(JSON.parse(text) as Json, "exact");

type Recorded = Extract<StoredCase["fixtures"][number], { kind: "recorded" }>;

/** Whether an earlier answer to the input of this one is another. Each text has to be JSON. */
function isContradicting(earlier: Map<string, string>, { link, inputText, outputText }: Recorded) {
  const call = JSON.stringify(targetTuple(link.target)) + exactText(inputText);
  const output = exactText(outputText);
  const known = earlier.get(call) ?? output;
  earlier.set(call, known);
  return known !== output;
}

function fixtureDiagnostics(caseId: string, fixtures: StoredCase["fixtures"]): SavedDiagnostic[] {
  const faults = targetFaultsOf(fixtures);
  const recorded = new Map<string, string>();
  return fixtures.flatMap((one, fixture) => {
    const subject = { kind: "case", caseId, field: "fixtures", fixture } as const;
    const code = faults[fixture];
    const found = fixtureTextDiagnostics(subject, one);
    const isCompared = one.kind === "recorded" && !code && found.length === 0;
    return [
      ...(code ? [{ subject: { ...subject, part: "target" } as const, code, message: targetFaults[code] }] : []),
      ...found,
      ...(isCompared && isContradicting(recorded, one)
        ? [{ subject: { ...subject, part: "outputText" } as const, ...contradiction }]
        : []),
    ];
  });
}

const caseDiagnostics = (caseId: string, one: StoredCase, written: Written): readonly SavedDiagnostic[] => [
  ...caseTextFields.flatMap(field => {
    const text = written.has(field) ? one[field] : null;
    return text === null ? [] : objectDiagnostics({ kind: "case", caseId, field }, text);
  }),
  ...(written.has("fixtures") ? fixtureDiagnostics(caseId, one.fixtures) : []),
];

export const caseFindings = (caseId: string, one: StoredCase, written: Written): Findings =>
  bounded(caseDiagnostics(caseId, one, written));

/** Of every field, however many there are. */
export const allCaseDiagnostics = (caseId: string, one: StoredCase) =>
  caseDiagnostics(caseId, one, new Set([...caseTextFields, "fixtures"]));
