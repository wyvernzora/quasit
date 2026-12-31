import { compileForeignSchema, compileSchema, type JsonObject } from "@quasit/core";

import { caseTextFields } from "../../commands/bounds.js";
import type { Product } from "../../prepare/product.js";
import { caseDigest, decodeCase, type StoredCase } from "../../save/authored.js";
import type { SavedDiagnostic } from "../../save/diagnostic.js";
import { allCaseDiagnostics } from "../../save/findings.js";
import type { SavedCase } from "../../save/membership.js";
import type { CaseRecord } from "../job.js";
import type { CheckFinding } from "../result.js";

import type { CheckedBindings, TargetInterface } from "./bindings.js";
import { targetKey } from "./notes.js";

export interface CaseSetting {
  readonly fits: Fits;
  /** The contract of each checked task that was prepared. */
  readonly contracts: ReadonlyMap<string, Product["contract"] | undefined>;
  readonly interfaces: CheckedBindings["interfaces"];
  /** Whether the snapshot, or the server beside it, has the thing. */
  readonly isThere: (target: StoredCase["fixtures"][number]["link"]["target"]) => boolean;
}

export interface CheckedCase {
  readonly caseId: string;
  readonly findings: readonly CheckFinding[];
  /** By `targetKey`, the targets of which every call has an answer that fits. */
  readonly mocked: ReadonlySet<string>;
}

/** The case, or nothing for bytes that are not the ones that the snapshot selects. */
export function storedCase({ authored }: CaseRecord, { name, taskId, digest }: SavedCase): StoredCase | undefined {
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

type Fits = (text: string, schema: JsonObject, tier?: TargetInterface["schemaTier"]) => boolean;

/** Whether a text, which is known to be a JSON object, is one that the schema takes. Compiles each schema once. */
export function schemaChecks(): Fits {
  const compiled = new Map<JsonObject, ReturnType<typeof compileSchema>>();
  return (text, schema, tier) => {
    const isValid = compiled.get(schema) ?? (tier === "foreign" ? compileForeignSchema : compileSchema)(schema);
    compiled.set(schema, isValid);
    return isValid(JSON.parse(text));
  };
}

const mismatches = {
  inputText: "This is not what the task takes",
  expectedOutputText: "This is not what the task gives",
} as const;

type ComparedField = (typeof caseTextFields)[number];

/** What is wrong with the texts of these fields, each of which is a JSON object if it is there. */
function textFindings(one: StoredCase, fields: readonly ComparedField[], { contracts, fits }: CaseSetting) {
  const contract = contracts.get(one.taskId);
  if (!contract) {
    return [];
  }
  const schemas = { inputText: contract.input, expectedOutputText: contract.output };
  return fields
    .filter(field => one[field] !== null && !fits(one[field], schemas[field]))
    .map((field): CheckFinding => ({ code: "schema_mismatch", message: mismatches[field], field }));
}

type StoredFixture = StoredCase["fixtures"][number];

/**
 * What is wrong with an answer beside its texts. One for what no checked task calls is never used, and is left alone, as
 * is one for a tool of which the tasks expect different interfaces.
 */
function fixtureFault(one: StoredFixture, { interfaces, isThere, fits }: CaseSetting) {
  const { link, outputText } = one;
  const { target } = link;
  if (target.kind === "unresolved" || !isThere(target)) {
    return { code: "broken_target", message: "What this answers for is not there" };
  }
  const known = interfaces.get(targetKey(target));
  if (known && one.kind === "recorded" && !fits(one.inputText, known.input, known.schemaTier)) {
    return { code: "schema_mismatch", message: "This input is not what the target takes" };
  }
  if (known && !fits(outputText, known.output, known.schemaTier)) {
    return { code: "schema_mismatch", message: "This output is not what the target gives" };
  }
  return undefined;
}

/** Hold a case to its task and to what that calls. Nothing is run. */
export function checkCase(caseId: string, one: StoredCase, setting: CaseSetting): CheckedCase {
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
      found.push({ ...fault, field: "fixtures", fixture });
    } else if (answer.kind === "mock" && answer.link.target.kind !== "unresolved") {
      mocked.add(targetKey(answer.link.target));
    }
  });
  return { caseId, findings: [...findings, ...found], mocked };
}
