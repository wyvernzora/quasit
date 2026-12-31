import { Ajv2020 } from "ajv/dist/2020.js";

import {
  codes,
  type Json,
  QuasitError,
  snapshotJson,
  type TaskLimits,
  type TaskRevision,
  type TestPlan,
} from "@quasit/core";

import { maxEnvelopeBytes } from "../frames/envelope.js";
import type { EnvelopeBody, TestRules } from "../frames/kinds.js";
import { testRules } from "../frames/test-rules.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

import { readModelGrants } from "./model-grants.js";

const isRules = new Ajv2020({ strict: true, ownProperties: true }).compile<TestRules>(testRules);

const invalid = (place: string, rule: string) => new QuasitError(codes.invalid, `test${place} ${rule}`);

/** What whoever starts a run asks for. The two are apart, so that no plan, such as a saved one, asks to pay. */
interface Asked {
  readonly plan: TestPlan | undefined;
  /** The model requests that the starter consents to for this run alone. */
  readonly modelGrants: Json | undefined;
}

/**
 * The rules of a test run, in the one form in which they are sealed, or undefined for any other run. They share nothing
 * with what the caller gave. Refuses all of it for one part that is not exact, and repeats nothing of it. `limits` are
 * those of the run.
 */
export function readTestRules({ plan, modelGrants }: Asked, limits: TaskLimits): TestRules | undefined {
  if (plan === undefined) {
    if (modelGrants !== undefined) {
      throw new QuasitError(codes.invalid, "Model grants need a test plan");
    }
    return undefined;
  }
  const grants = modelGrants === undefined ? [] : readModelGrants(ownJson("modelGrants", modelGrants), limits);
  return exactRules({ live: [], answers: {}, ...ownPlan(plan), modelGrants: grants });
}

function ownPlan(plan: TestPlan) {
  const own = ownJson("test", plan as Json);
  if (typeof own !== "object" || own === null || Array.isArray(own) || "modelGrants" in own) {
    throw invalid("", "must be a test plan, without the model grants of a start");
  }
  return own;
}

function exactRules(rules: unknown): TestRules {
  if (!isRules(rules)) {
    const [fault] = isRules.errors ?? [];
    throw invalid(placeOf(fault?.instancePath ?? ""), fault?.message ?? "must be a test plan");
  }
  return rules;
}

/** A copy of JSON data whose text an envelope could hold. The checks visit an object once for each of its places. */
function ownJson(what: string, value: Json) {
  const { data, bytes } = snapshotJson({ value });
  if (bytes > maxEnvelopeBytes) {
    throw new QuasitError(codes.invalid, `${what} must not take more than ${String(maxEnvelopeBytes)} bytes`);
  }
  return data.value as Json;
}

/** A place among the answers has the name of its target, which the caller chose. */
const placeOf = (path: string) => (path.startsWith("/answers") ? "/answers" : path);

/**
 * Refuse an envelope that was opened, but whose rules and terms admission would not have put together: a test run
 * whose terms are for the server's own state, any other whose terms are not, or grants over the run's own limits.
 */
export function refuseOtherRules({ test, terms, limits }: Pick<EnvelopeBody, "test" | "terms" | "limits">) {
  if ((terms.state === "private") !== (test !== undefined)) {
    throw new RecordRefusal(refusalCodes.invalid, "the terms are for another state");
  }
  try {
    readModelGrants(test?.modelGrants as Json | undefined, limits);
  } catch {
    throw new RecordRefusal(refusalCodes.invalid, "the model grants are for another run");
  }
}

/** Refuse a grant for anything but a task, at its very revision, that the run can reach. */
export function refuseOtherGrants(reached: readonly TaskRevision[], { modelGrants }: TestRules) {
  const revisions = new Map(reached.map(({ manifest, revision }) => [manifest.name, revision]));
  const other = modelGrants.findIndex(({ task, revision }) => revisions.get(task) !== revision);
  if (other !== -1) {
    const rule = "must be for a task that the run can reach, at the revision that it is admitted with";
    throw new QuasitError(codes.invalid, `modelGrants/${String(other)} ${rule}`);
  }
}
