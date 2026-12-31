import { addAbortListener } from "node:events";

import type { Pool, PoolClient } from "pg";

import { guarded } from "../../store/failure.js";
import { UnknownCommitError } from "../../store/lock/decision.js";
import type { Queryable } from "../../store/queryable.js";

/** Where a change gets the session for its transaction. */
export type Sessions = Pick<Pool, "connect">;

export interface Guarding<Result> {
  /** Aborts when nobody waits for the change any more. */
  readonly signal: AbortSignal;
  /** Throws if the change may not be committed. It is called right before the commit is sent. */
  readonly refuse: () => void;
  readonly work: (db: Queryable) => Promise<Result>;
}

/** How long a commit that was sent may stay unanswered once nobody waits for the change any more. */
const acknowledgedWithinMs = 1_000;

/**
 * Do the work in one transaction, once. Until the commit is sent, an abort ends the session with whatever it waits for,
 * so that nothing of the work can ever be committed. Fails with an `UnknownCommitError` if the commit is not confirmed.
 * After any other failure nothing was committed.
 */
export async function changeOnce<Result>(sessions: Sessions, guarding: Guarding<Result>): Promise<Result> {
  const { signal, refuse, work } = guarding;
  const session = await connected(sessions, signal);
  const ending = endable(session);
  let isSent = false;
  const listener = addAbortListener(signal, () => {
    if (isSent) {
      setTimeout(ending.end, acknowledgedWithinMs).unref();
    } else {
      ending.end();
    }
  });
  try {
    await guarded(session.query("BEGIN ISOLATION LEVEL READ COMMITTED"));
    const result = await work(session);
    refuse();
    isSent = true;
    await commit(session);
    ending.giveBack();
    return result;
  } catch (error) {
    // Not a rollback, which would wait for a statement that is still under way.
    ending.end();
    if (!isSent) {
      signal.throwIfAborted();
    }
    throw error;
  } finally {
    listener[Symbol.dispose]();
  }
}

/** Waits for a session no longer than anybody waits for the change. One that comes later is given back unused. */
async function connected(sessions: Sessions, signal: AbortSignal): Promise<PoolClient> {
  signal.throwIfAborted();
  const aborted = Promise.withResolvers<undefined>();
  const listener = addAbortListener(signal, () => {
    aborted.resolve(undefined);
  });
  try {
    const connecting = guarded(sessions.connect());
    const session = await Promise.race([connecting, aborted.promise]);
    if (session && !signal.aborted) {
      return session;
    }
    void connecting.then(
      late => {
        late.release();
      },
      () => undefined,
    );
    signal.throwIfAborted();
    throw new Error("The change was stopped");
  } finally {
    listener[Symbol.dispose]();
  }
}

/** The session, which is let go of once, whoever does it. */
function endable(session: PoolClient) {
  // Its connection can break while it waits for nothing, which would end the process if nothing listened.
  const ignore = () => undefined;
  session.on("error", ignore);
  let isLetGo = false;
  const letGo = (isBroken: boolean) => {
    if (!isLetGo) {
      isLetGo = true;
      session.release(isBroken);
      session.off("error", ignore);
    }
  };
  return {
    end: () => {
      letGo(true);
    },
    giveBack: () => {
      letGo(false);
    },
  };
}

async function commit(session: PoolClient) {
  const { command } = await session.query("COMMIT").catch((error: unknown) => {
    throw new UnknownCommitError(error);
  });
  if (command !== "COMMIT") {
    throw new Error("The change was rolled back, since a statement in it had failed");
  }
}
