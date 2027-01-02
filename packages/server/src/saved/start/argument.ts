import { codes, compileSchema, type JsonObject, QuasitError, snapshotJson } from "@quasit/core";

import { digestOf } from "../../durable/admission/catalog.js";
import type { RunSelectors } from "../../durable/admission/selectors.js";
import { storedTool } from "../../durable/admission/terms.js";
import { sealSavedRun } from "../../durable/frames/saved-run/argument.js";
import type { SavedRunBody, SavedTestRules } from "../../durable/frames/saved-run/body.js";
import { authorityOrder } from "../../durable/frames/saved-run/rules.js";
import { RecordRefusal } from "../../durable/refusal.js";
import { rememberedFault } from "../activate/effect/input.js";
import type { Situation } from "../activate/effect/situation.js";
import type { Refusal } from "../admit/refusal.js";
import type { RunTerms } from "../admit/terms.js";
import type { CheckContext } from "../check/context.js";
import { mismatchOf } from "../check/content/mismatch.js";
import type { CheckEvidence } from "../check/run/evidence.js";

import type { StartBasis } from "./basis.js";
import type { Given } from "./given.js";
import { RefusedStart } from "./refused.js";
import type { Admitting, ServerTool, Start } from "./start.js";

/** All that is known of a run once nothing refuses it but what it is given. */
export interface AllowedStart {
  readonly start: Start;
  readonly given: Given;
  readonly basis: StartBasis;
  readonly settings: CheckContext["settings"];
  readonly situation: Situation;
  readonly evidence: CheckEvidence;
  readonly terms: RunTerms;
}

/** What a task is to be evaluated with. */
type Evaluated = Pick<Given, "root" | "input">;

const ofRoot = (code: string, { root: id }: Evaluated): Refusal => ({ code, kind: "task", id });

/** A copy of the input, as the root takes it. */
function acceptedInput(situation: Situation, given: Evaluated): JsonObject | null {
  const schema = situation.tasks.get(given.root)?.contract?.input;
  if (!schema) {
    throw new QuasitError(codes.internal, "A task without a contract has terms");
  }
  if (given.input === null) {
    return null;
  }
  let input;
  try {
    input = snapshotJson(given.input).data;
  } catch {
    throw new RefusedStart(ofRoot("unrecordable", given));
  }
  const mismatch = mismatchOf(compileSchema(schema), input);
  if (mismatch) {
    throw new RefusedStart({ ...ofRoot("input_refused", given), ...mismatch });
  }
  return input;
}

/** What a start refuses an input of a task for that has terms, and where in it. */
export function refusedInput(situation: Situation, given: Evaluated): readonly Refusal[] {
  try {
    acceptedInput(situation, given);
    return [];
  } catch (error) {
    if (error instanceof RefusedStart) {
      return error.refusals;
    }
    throw error;
  }
}

/** The same without the place, and looked for only once. */
export function inputRefusals(situation: Situation, given: Evaluated): readonly Refusal[] {
  const schema = situation.tasks.get(given.root)?.contract?.input ?? {};
  const code = rememberedFault(["start", schema, given.input], () => refusedInput(situation, given)[0]?.code);
  return code === undefined ? [] : [ofRoot(code, given)];
}

function selectorsOf(
  epoch: string,
  { given, basis, settings, evidence, terms }: Omit<AllowedStart, "start">,
): RunSelectors {
  const { selected, snapshotId } = basis;
  return {
    ...{ form: 1, epoch, origin: given.origin, basis: selected, settings },
    snapshot: { id: snapshotId, membershipDigest: evidence.subject.membershipDigest },
    validation: { id: evidence.subject.attemptId, checksum: evidence.checksum },
    ...{ root: given.root, tasks: terms.tasks },
  };
}

function boundTools(tools: readonly ServerTool[], { tasks }: RunTerms) {
  const bound = new Set(
    tasks.flatMap(({ bindings }) => bindings.flatMap(({ target }) => (target.kind === "builtin" ? [target.id] : []))),
  );
  return tools.filter(({ id }) => bound.has(id)).map(({ tool }) => storedTool(tool));
}

function testRules(start: Start, { models }: RunTerms): SavedTestRules | null {
  if (start.kind !== "test" || models.kind !== "granted") {
    return null;
  }
  return { answers: "answers" in start.given ? start.given.answers : null, modelGrants: models.grants };
}

/** What a run is given, or a poll, in whose place a source is loaded. Throws a `RefusedStart` for another input. */
export const bodyOf = (
  { epoch, tools }: Pick<Admitting, "epoch" | "tools">,
  allowed: Omit<AllowedStart, "start">,
  test: SavedTestRules | null = null,
): SavedRunBody => ({
  selectors: selectorsOf(epoch, allowed),
  authorities: allowed.terms.authorities.toSorted(authorityOrder),
  workflow: allowed.given.automation?.id ?? null,
  start: allowed.given.start,
  input: acceptedInput(allowed.situation, allowed.given),
  limits: allowed.terms.limits,
  tools: boundTools(tools, allowed.terms),
  test,
});

/** The sealed argument of the run of this ID. Throws a `RefusedStart` for what it cannot be given. */
export async function sealedArgument(
  admitting: Pick<Admitting, "epoch" | "tools" | "keys">,
  id: string,
  allowed: AllowedStart,
) {
  const body = bodyOf(admitting, allowed, testRules(allowed.start, allowed.terms));
  try {
    const sealed = await sealSavedRun(id, body, admitting.keys);
    return { body, sealed, digest: digestOf(sealed) };
  } catch (error) {
    throw error instanceof RecordRefusal ? new RefusedStart(ofRoot("unrecordable", allowed.given)) : error;
  }
}
