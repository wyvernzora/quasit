import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, type Json, QuasitError, type TaskLimits } from "@quasit/core";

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
 * Keeps what each grant has left. The function it answers takes one request off its grant, before that is sent, and
 * answers what to call with the tokens that the request used. An amount that is no count spends the grant. As many
 * requests as the grant has can be under way before any tells its tokens, so the tokens used can pass the ceiling by
 * what all of them use, and a request that never tells takes none off. The grants are those that `readModelGrants`
 * answered: others are not checked here, and a ceiling beyond the safe integers may never run out.
 */
export function modelRequestReserver(grants: readonly ModelGrant[]) {
  // Reversed, since the last of a key stays in a map and the first of two grants of the same names is to count.
  const balances = new Map(
    grants.toReversed().map(grant => [requestKey(grant), { requests: grant.maxRequests, tokens: grant.maxTokens }]),
  );
  return (request: ModelRequest) => {
    const left = balances.get(requestKey(request));
    if (!left) {
      throw new QuasitError(codes.unavailable, "No model grant for this request");
    }
    // Not equality with zero, which NaN and an absent ceiling would pass.
    if (!(left.requests > 0 && left.tokens > 0)) {
      throw new QuasitError(codes.limit, "The model grant for this request is spent");
    }
    left.requests -= 1;
    return (tokens: number) => {
      const isCount = Number.isSafeInteger(tokens) && tokens >= 0;
      left.tokens = isCount ? Math.max(0, left.tokens - tokens) : 0;
    };
  };
}
