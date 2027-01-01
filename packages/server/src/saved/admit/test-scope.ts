import { Ajv2020 } from "ajv/dist/2020.js";

import { type JsonObject, snapshotJson } from "@quasit/core";

import type { SelectedCase } from "../../durable/admission/selectors.js";
import { maxEnvelopeBytes } from "../../durable/frames/envelope.js";
import { closed, distinct } from "../../durable/frames/parts.js";
import type { Queryable } from "../../store/queryable.js";
import { testedRows } from "../../store/saved/validation/membership.js";
import type { TestScope } from "../check/queue.js";
import { isExact } from "../commands/parse.js";

import type { AskedTest } from "./asked.js";
import { askedTest } from "./asked-form.js";
import { testDigests } from "./test-digests.js";

/** What a test is, or why there can be none of it, whatever the settings are. */
export type ScopedTest =
  | {
      readonly state: "scoped";
      readonly scope: TestScope;
      /** As the snapshot has it, or null for a test that is given its answers. */
      readonly case: SelectedCase | null;
    }
  /** There is no such snapshot. */
  | { readonly state: "stale" }
  | {
      readonly state: "refused";
      /** The snapshot does not have the root, or not the case as one of the root. Or no start could ask for this. */
      readonly reason: "unknown member" | "malformed";
    };

const isAskedTest = new Ajv2020({ discriminator: true, keywords: [distinct] }).compile<AskedTest>(closed(askedTest));

/** A copy of what the test is asked for, if a request to start it could ask for the same. */
function exactlyAsked({ root, may, given }: AskedTest): AskedTest | undefined {
  try {
    const { data, bytes } = snapshotJson({ root, may, given } as unknown as JsonObject);
    const own: unknown = data;
    return bytes <= maxEnvelopeBytes && isAskedTest(own) && isExact(data) ? own : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The scope of the check of a test, by what the test is asked for. The start of a test makes it again from what it is
 * asked for, so a check is of no other test than the one that it lets start. The input of a test that is given its
 * answers is no part of the scope: the start holds that to the task.
 */
export async function scopeOfTest(db: Queryable, snapshotId: string, asked: AskedTest): Promise<ScopedTest> {
  const exact = exactlyAsked(asked);
  if (!exact) {
    return { state: "refused", reason: "malformed" };
  }
  const { root, may, given } = exact;
  const members = { root, ...("caseId" in given && { caseId: given.caseId }) };
  const tested = await testedRows(db, snapshotId, members);
  if (!tested) {
    return { state: "stale" };
  }
  if (!tested.isInside) {
    return { state: "refused", reason: "unknown member" };
  }
  const test = testDigests(may, tested.case ?? ("answers" in given ? given.answers : []));
  return { state: "scoped", scope: { kind: "test", ...members, test }, case: tested.case };
}
