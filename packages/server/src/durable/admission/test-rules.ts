import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, type JsonObject, QuasitError, snapshotJson, type TestPlan } from "@quasit/core";

import { maxEnvelopeBytes } from "../frames/envelope.js";
import type { EnvelopeBody, TestRules } from "../frames/kinds.js";
import { testRules } from "../frames/test-rules.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

const isRules = new Ajv2020({ strict: true, ownProperties: true }).compile<TestRules>(testRules);

const invalid = (place: string, rule: string) => new QuasitError(codes.invalid, `test${place} ${rule}`);

/**
 * The rules of a test run, in the one form in which they are sealed. They share nothing with the caller's plan. Refuses
 * the whole plan for one part that is not exact, and repeats nothing of it.
 */
export function readTestRules(plan: TestPlan): TestRules {
  const { data, bytes } = snapshotJson(plan as JsonObject);
  // Before the check, which visits an object once for each of its places.
  if (bytes > maxEnvelopeBytes) {
    throw invalid("", `must not take more than ${String(maxEnvelopeBytes)} bytes`);
  }
  const rules: unknown = { live: [], answers: {}, ...data };
  if (!isRules(rules)) {
    const [fault] = isRules.errors ?? [];
    throw invalid(placeOf(fault?.instancePath ?? ""), fault?.message ?? "must be a test plan");
  }
  return rules;
}

/** A place among the answers has the name of its target, which the caller chose. */
const placeOf = (path: string) => (path.startsWith("/answers") ? "/answers" : path);

/** Refuse a test run whose terms are for the server's own state, and any other whose terms are not. */
export function refuseOtherState({ test, terms }: Pick<EnvelopeBody, "test" | "terms">) {
  if ((terms.state === "private") !== (test !== undefined)) {
    throw new RecordRefusal(refusalCodes.invalid, "the terms are for another state");
  }
}
