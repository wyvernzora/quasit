import type { Pool, PoolClient } from "pg";

import type { Sessions } from "../../../dist/durable/changes/transaction.js";

/** What becomes of a commit: it is as usual, only its answer is lost, or it is lost itself. */
export type Fate = "answered" | "unanswered" | "unsent";

/** The connection is lost with a commit, or the test hears of it and nothing ever goes on. */
export type Losing = () => Promise<never>;

const disconnected: Losing = () => Promise.reject(new Error("Connection terminated unexpectedly"));

/** The sessions of the pool, whose commits come to these ends in turn. Any after them is as usual. */
export function losingCommits(pool: Pool, given: readonly Fate[], lose = disconnected): Sessions {
  const fates = [...given];
  const query = (session: PoolClient) => async (text: string, values?: unknown[]) => {
    const fate = text === "COMMIT" ? (fates.shift() ?? "answered") : "answered";
    if (fate === "unsent") {
      return lose();
    }
    const answer = await session.query(text, values);
    return fate === "answered" ? answer : lose();
  };
  const connect = async () => {
    const session = await pool.connect();
    const release = (isBroken?: boolean) => {
      session.release(isBroken);
    };
    return Object.assign(Object.create(session) as PoolClient, { query: query(session), release });
  };
  return { connect: connect as Pool["connect"] };
}
