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

function fixtureDiagnostics(caseId: string, fixtures: StoredCase["fixtures"]): SavedDiagnostic[] {
  const faults = targetFaultsOf(fixtures);
  return fixtures.flatMap((one, fixture) => {
    const subject = { kind: "case", caseId, field: "fixtures", fixture } as const;
    const code = faults[fixture];
    return [
      ...(code ? [{ subject: { ...subject, part: "target" } as const, code, message: targetFaults[code] }] : []),
      ...(one.kind === "recorded" ? objectDiagnostics({ ...subject, part: "inputText" }, one.inputText) : []),
      ...objectDiagnostics({ ...subject, part: "outputText" }, one.outputText),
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
