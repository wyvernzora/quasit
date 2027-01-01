import { codes, type JsonObject, QuasitError, type TaskLimits } from "@quasit/core";

import { readModelGrants } from "../../durable/admission/model-grants.js";
import type { SelectedCase } from "../../durable/admission/selectors.js";
import type { ModelGrant } from "../../durable/frames/kinds.js";
import type { GivenAnswer } from "../../durable/frames/saved-run/body.js";
import type { ObjectId, VersionId } from "../identity/ids.js";
import type { Target } from "../link/target.js";

/** What whoever starts a test lets it really ask of one model for one task, at the version that it is admitted with. */
export interface SavedModelGrant extends Omit<ModelGrant, "task" | "revision"> {
  readonly taskId: ObjectId;
  readonly version: VersionId;
}

/** What a test may really do. Whatever is left out is answered by a fixture, or refused when it is called. */
export interface TestMay {
  /** A tool of the server's own acts on a state of the run alone. */
  readonly live: readonly Target[];
  readonly modelGrants: readonly SavedModelGrant[];
}

/** A test of one root, as whoever asks for it says it, for its check as for its start. */
export interface AskedTest {
  readonly root: ObjectId;
  readonly may: TestMay;
  /** A saved case, which has its own input and answers, or both of them. */
  readonly given:
    { readonly caseId: string } | { readonly input: JsonObject; readonly answers: readonly GivenAnswer[] };
}

/** What a run is asked for, by IDs alone. */
export type Asked =
  | { readonly kind: "live"; readonly root: ObjectId }
  | { readonly kind: "test"; readonly root: ObjectId; readonly case: SelectedCase | null; readonly may: TestMay };

/** The models that a run may pay for. */
export type PaidModels =
  /** Those that the products name which the run is pinned to, within its limits. */
  | { readonly kind: "pinned" }
  /** Those of these grants and no other, so that a test without one pays for nothing. */
  | { readonly kind: "granted"; readonly grants: readonly SavedModelGrant[] };

/** A grant as `readModelGrants` takes it. Its text leaves out a member that is missing, which is refused there. */
function namedGrant({ taskId, version, provider, model, maxRequests, maxTokens, ...others }: SavedModelGrant) {
  if (Object.keys(others).length > 0) {
    throw new QuasitError(codes.invalid, "A model grant must have no other members");
  }
  return { task: taskId, revision: version, provider, model, maxRequests, maxTokens } satisfies ModelGrant;
}

/** Throws `invalid` for grants that are not exact, that repeat one another or that are over the limits of the run. */
export function paidModels(asked: Asked, limits: TaskLimits): PaidModels {
  if (asked.kind === "live") {
    return { kind: "pinned" };
  }
  const grants = readModelGrants(asked.may.modelGrants.map(namedGrant), limits);
  return {
    kind: "granted",
    grants: grants.map(({ task, revision, ...grant }) => ({
      ...{ taskId: task as ObjectId, version: revision as VersionId },
      ...grant,
    })),
  };
}
