import { UnknownCommitError } from "../../store/lock/decision.js";
import { changeOnce, type Guarding, type Sessions } from "../changes/transaction.js";

export type Deciding<Result> = Pick<Guarding<Result>, "signal" | "work">;

/**
 * Do the work in one transaction, and once more if it is not known whether that was committed. The work has to lock the
 * same row first in both, whether that is the automation's or the run's. The second then waits until the first commit
 * has come to its end, and finds what that left. If the second transaction fails too, this fails with the
 * `UnknownCommitError` of the first.
 */
export async function decide<Result>(sessions: Sessions, deciding: Deciding<Result>): Promise<Result> {
  const once = () => inTransaction(sessions, deciding);
  try {
    return await once();
  } catch (error) {
    if (!(error instanceof UnknownCommitError)) {
      throw error;
    }
    return await once().catch(() => {
      throw error;
    });
  }
}

/** Do the work in one transaction, which is not committed once the signal has aborted. */
export function inTransaction<Result>(sessions: Sessions, { signal, work }: Deciding<Result>): Promise<Result> {
  const refuse = () => {
    signal.throwIfAborted();
  };
  return changeOnce(sessions, { signal, refuse, work });
}
