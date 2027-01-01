import type { Queryable } from "../../store/queryable.js";
import { reserveModelSpend, type SpendRequest } from "../../store/spend/reserve.js";
import { settleModelSpend } from "../../store/spend/settle.js";
import type { ChangeHost } from "../changes/make.js";
import { type ChangeOwner, holdOwner } from "../changes/owner.js";
import { changeOnce, type Guarding } from "../changes/transaction.js";

/** Where the spend of executions is stored: in the database that has the executions. */
export interface SpendHost extends Pick<ChangeHost, "sessions" | "holdReservation"> {
  readonly db: Queryable;
}

/** One request to a model, a repeated one included. `refuse` is called right before the charge is committed. */
interface Asking extends Omit<SpendRequest, "key">, Pick<Guarding<unknown>, "signal" | "refuse"> {
  readonly owner: ChangeOwner;
  readonly path: string;
  readonly attempt: number;
}

/** The attempt is charged already. It may have been sent, so nobody may send it now. */
export class RepeatedAttemptError extends Error {
  override name = "RepeatedAttemptError";
}

/**
 * Charge a request to its execution before it is sent, and answer what to call with the tokens that it used. Whoever
 * gets an answer is the only one that ever does for this attempt. The lock on the owner is held until the charge is
 * committed, so the requests of one execution are charged one after another and none once it was stopped.
 *
 * The tokens can also be told after that, since telling them asks for no owner. A request whose tokens nobody tells
 * stays charged, as one request and with its bound if it has one.
 */
export async function chargeRequest(host: SpendHost, asking: Asking) {
  const { owner, path, attempt, signal, refuse, ...spend } = asking;
  const key = { execution: { kind: owner.kind, id: owner.id }, path, attempt };
  const work = async (db: Queryable) => {
    await holdOwner(db, owner, host.holdReservation);
    const { outcome } = await reserveModelSpend(db, { ...spend, key });
    if (outcome === "existing") {
      throw new RepeatedAttemptError("This attempt of a model request is charged already");
    }
  };
  await changeOnce(host.sessions, { signal, refuse, work });
  return (tokens: number) => settleModelSpend(host.db, key, tokens);
}
