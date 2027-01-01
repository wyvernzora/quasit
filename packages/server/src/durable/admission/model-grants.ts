import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, type Json, QuasitError, type TaskLimits } from "@quasit/core";

import { validText } from "../../store/failure.js";
import type { SpendRequest } from "../../store/spend/reserve.js";
import type { ModelGrant, ModelRequest } from "../frames/kinds.js";
import { modelGrantList } from "../frames/test-rules.js";

type RunCeilings = Pick<TaskLimits, "maxModelRequests" | "maxTokens">;

const isGrantList = new Ajv2020({ strict: true, ownProperties: true }).compile<readonly ModelGrant[]>(modelGrantList);

/** Equal only for requests of the same four names, each compared as it is. */
const requestKey = ({ task, revision, provider, model }: ModelRequest) =>
  JSON.stringify([task, revision, provider, model]);

/** `place` is a JSON Pointer into the list. Neither it nor `rule` may hold anything the caller chose. */
const invalid = (place: string, rule: string) => new QuasitError(codes.invalid, `modelGrants${place} ${rule}`);

/**
 * A copy of the grants given with a start. Refuses the whole list for one that is not exact. The value is one that was
 * parsed from JSON of a bounded size and `run` is trusted: nothing else is defended against.
 */
export function readModelGrants(value: Json | undefined, run: RunCeilings): readonly ModelGrant[] {
  if (value === undefined) {
    return [];
  }
  const grants = plainCopy(value);
  if (!isGrantList(grants)) {
    const [fault] = isGrantList.errors ?? [];
    throw invalid(fault?.instancePath ?? "", fault?.message ?? "must be a list of grants");
  }
  validText(...grants.flatMap(({ task, revision, provider, model }) => [task, revision, provider, model]));
  refuseOverRun(grants, run);
  refuseRepeated(grants);
  return grants;
}

/** Parsed from the value's JSON text, so that it shares nothing with the value and is what is checked. */
function plainCopy(value: Json): unknown {
  try {
    return JSON.parse(JSON.stringify(value)) as unknown;
  } catch {
    throw invalid("", "must be plain data");
  }
}

function refuseOverRun(grants: readonly ModelGrant[], run: RunCeilings) {
  for (const [index, { maxRequests, maxTokens }] of grants.entries()) {
    if (maxRequests > run.maxModelRequests) {
      throw invalid(`/${String(index)}/maxRequests`, "must not be over the run's maxModelRequests");
    }
    if (maxTokens > run.maxTokens) {
      throw invalid(`/${String(index)}/maxTokens`, "must not be over the run's maxTokens");
    }
  }
}

function refuseRepeated(grants: readonly ModelGrant[]) {
  const places = new Map<string, number>();
  for (const [index, grant] of grants.entries()) {
    const key = requestKey(grant);
    const first = places.get(key);
    if (first !== undefined) {
      const rule = `must not have the task, revision, provider and model of modelGrants/${String(first)}`;
      throw invalid(`/${String(index)}`, rule);
    }
    places.set(key, index);
  }
}

/**
 * What a test run may spend on the request, by its grant of exactly these names. The grants are those that
 * `readModelGrants` answered. The tokens of a request are known only once it has ended, so those under way can pass the
 * ceiling together.
 */
export function allowanceFor(
  grants: readonly ModelGrant[],
  request: ModelRequest,
): Pick<SpendRequest, "grant" | "limits"> {
  const granted = grants.find(grant => requestKey(grant) === requestKey(request));
  if (!granted) {
    throw new QuasitError(codes.unavailable, "No model grant for this request");
  }
  const { maxRequests, maxTokens, ...grant } = granted;
  return { grant, limits: { maxRequests, maxTokens, tokenCeiling: "soft" } };
}
