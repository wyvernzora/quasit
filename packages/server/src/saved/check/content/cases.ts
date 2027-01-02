import { compileForeignSchema, compileSchema, type JsonObject } from "@quasit/core";

import { caseTextFields } from "../../commands/bounds.js";
import type { Target } from "../../link/target.js";
import type { Product } from "../../prepare/product.js";
import { caseDigest, decodeCase, type CaseFields } from "../../save/authored.js";
import type { SavedDiagnostic } from "../../save/diagnostic.js";
import { allCaseDiagnostics } from "../../save/findings.js";
import type { SavedCase } from "../../save/membership.js";
import type { CaseRecord } from "../job.js";
import type { CheckFinding } from "../result.js";

import type { CheckedBindings, TargetInterface } from "./bindings.js";
import { type Mismatch, mismatchOf } from "./mismatch.js";
import { targetKey, toldTarget } from "./notes.js";

export interface CaseSetting {
  readonly mismatchIn: MismatchIn;
  /** The contract of each checked task that was prepared. */
  readonly contracts: ReadonlyMap<string, Product["contract"] | undefined>;
  readonly interfaces: CheckedBindings["interfaces"];
  /** Whether the snapshot, or the server beside it, has the thing. */
  readonly isThere: (target: Target) => boolean;
}

export interface CheckedCase {
  readonly caseId: string;
  readonly findings: readonly CheckFinding[];
  /** By `targetKey`, the targets of which every call has an answer that fits. */
  readonly mocked: ReadonlySet<string>;
}

/** The case, or nothing for bytes that are not the ones that the snapshot selects. */
export function storedCase({ authored }: CaseRecord, { name, taskId, digest }: SavedCase): CaseFields | undefined {
  try {
    const one = decodeCase(authored);
    return caseDigest(authored) === digest && one.name === name && one.taskId === taskId ? one : undefined;
  } catch {
    return undefined;
  }
}

function findingOf({ subject, code, message, line, column }: SavedDiagnostic): CheckFinding {
  const place = { ...(line !== undefined && { line }), ...(column !== undefined && { column }) };
  const field = subject.kind === "workspace" ? {} : { field: subject.field };
  return { code, message, ...field, ...("fixture" in subject && { fixture: subject.fixture }), ...place };
}

type MismatchIn = (text: string, schema: JsonObject, tier?: TargetInterface["schemaTier"]) => Mismatch | undefined;

/** What keeps a text, which is known to be a JSON object, from being one that the schema takes. Compiles each schema once. */
export function schemaChecks(): MismatchIn {
  const compiled = new Map<JsonObject, ReturnType<typeof compileSchema>>();
  return (text, schema, tier) => {
    const isValid = compiled.get(schema) ?? (tier === "foreign" ? compileForeignSchema : compileSchema)(schema);
    compiled.set(schema, isValid);
    return mismatchOf(isValid, JSON.parse(text) as JsonObject);
  };
}

const mismatches = {
  inputText: "This is not what the task takes",
  expectedOutputText: "This is not what the task gives",
} as const;

type ComparedField = (typeof caseTextFields)[number];

/** What is wrong with the texts of these fields, each of which is a JSON object if it is there. */
function textFindings(one: CaseFields, fields: readonly ComparedField[], { contracts, mismatchIn }: CaseSetting) {
  const contract = contracts.get(one.taskId);
  if (!contract) {
    return [];
  }
  const schemas = { inputText: contract.input, expectedOutputText: contract.output };
  return fields
    .filter(field => one[field] !== null && mismatchIn(one[field], schemas[field]))
    .map((field): CheckFinding => ({ code: "schema_mismatch", message: mismatches[field], field }));
}

type StoredFixture = CaseFields["fixtures"][number];

interface FixtureFault {
  readonly code: string;
  readonly message: string;
  /** Where in the answer, below its `input` or its `output`, and how. */
  readonly mismatch?: Mismatch;
}

const misfit = (message: string, part: "input" | "output", found: Mismatch | undefined): FixtureFault | undefined =>
  found && { code: "schema_mismatch", message, mismatch: { ...found, pointer: `/${part}${found.pointer}` } };

/**
 * What is wrong with an answer beside its texts. One for what no checked task calls is never used, and is left alone, as
 * is one for a tool of which the tasks expect different interfaces.
 */
export function fixtureFault(
  one: StoredFixture,
  { interfaces, isThere, mismatchIn }: Pick<CaseSetting, "interfaces" | "isThere" | "mismatchIn">,
): FixtureFault | undefined {
  const { target, outputText } = one;
  if (!isThere(target)) {
    return { code: "broken_target", message: `What this answers for is not there: ${toldTarget(target)}` };
  }
  const known = interfaces.get(targetKey(target));
  if (!known) {
    return undefined;
  }
  const { input, output, schemaTier } = known;
  const given = one.kind === "recorded" ? mismatchIn(one.inputText, input, schemaTier) : undefined;
  return (
    misfit("This input is not what the target takes", "input", given) ??
    misfit("This output is not what the target gives", "output", mismatchIn(outputText, output, schemaTier))
  );
}

/** Hold a case to its task and to what that calls. Nothing is run. */
export function checkCase(caseId: string, one: CaseFields, setting: CaseSetting): CheckedCase {
  const findings = allCaseDiagnostics(caseId, one).map(findingOf);
  const isSound = (field: string, fixture?: number) =>
    !findings.some(finding => finding.field === field && finding.fixture === fixture);
  const sound = caseTextFields.filter(field => isSound(field));
  const found = textFindings(one, sound, setting);
  const mocked = new Set<string>();
  one.fixtures.forEach((answer, fixture) => {
    if (!isSound("fixtures", fixture)) {
      return;
    }
    const fault = fixtureFault(answer, setting);
    if (fault) {
      const { code, message } = fault;
      found.push({ code, message, field: "fixtures", fixture });
    } else if (answer.kind === "mock") {
      mocked.add(targetKey(answer.target));
    }
  });
  return { caseId, findings: [...findings, ...found], mocked };
}
