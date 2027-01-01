import { codes, QuasitError } from "@quasit/core";

import type { PostgresStores } from "../../store/open/postgres.js";
import { type NoticeDecision, readNotice, storeDecision } from "../../store/notices/decided.js";
import type { FailureKey } from "../../store/notices/events.js";
import type { Queryable } from "../../store/queryable.js";
import { lockHeads } from "../../store/saved/draft/heads.js";

export interface Dismissing {
  readonly decide: PostgresStores["decide"];
  /** Whether this operator may change what is live now. */
  readonly mayOperate: (session: Queryable, actor: string) => Promise<boolean>;
}

/** Who wants nobody to be told of a failure, and why. */
export interface Dismissal {
  readonly actor: string;
  readonly reason: string;
}

export type Dismissed =
  /** What is stored, which is another decision than this if one was there. */
  | { readonly state: "decided"; readonly decision: NoticeDecision }
  | { readonly state: "unknown" }
  | { readonly state: "unauthorized" };

const maxReasonBytes = 4096;

function checkReason(reason: string) {
  const isText = reason.trim() !== "" && reason.isWellFormed() && !reason.includes("\0");
  if (!isText || Buffer.byteLength(reason) > maxReasonBytes) {
    throw new QuasitError(codes.invalid, "The reason is empty, too long or not valid text");
  }
}

/** Decide that nobody is told of a pending failure. It is as final as any other decision, and never takes one's place. */
export async function dismissNotice(
  { decide, mayOperate }: Dismissing,
  key: FailureKey,
  { actor, reason }: Dismissal,
): Promise<Dismissed> {
  checkReason(reason);
  return decide(async ({ db }) => {
    await lockHeads(db);
    if (!(await mayOperate(db, actor))) {
      return { state: "unauthorized" };
    }
    const stored = await readNotice(db, key);
    if (!stored) {
      return { state: "unknown" };
    }
    const decision = stored.decision ?? (await storeDecision(db, key, { disposition: "dismissed", actor, reason }));
    return { state: "decided", decision };
  });
}
