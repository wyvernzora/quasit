import { AsyncResource } from "node:async_hooks";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { Pool, type PoolClient } from "pg";

import type { Sessions } from "../../../dist/durable/changes/transaction.js";
import { markInterrupted } from "../../../dist/durable/interruption/mark.js";
import type { Reading } from "../../../dist/durable/patient-read.js";
import type { RunBody } from "../../../dist/durable/workflow.js";
import { postgresInterruptionStore, type FoundInterruption } from "../../../dist/store/interruptions/store.js";
import { executed, record, released } from "../../support/durable/recorded.ts";
import { databaseUrl } from "../../support/store/admin.ts";

export const first: FoundInterruption = { reason: "unanswered_call", position: 3, path: "0/0/1", count: 2 };
const later: FoundInterruption = { reason: "timeout", position: 7, path: "0/2", count: 1 };

/** A context outside any run. */
const elsewhere = new AsyncResource("elsewhere");

interface Marking {
  readonly database: string;
  readonly id: string;
  readonly db: Pool;
  readonly sessions: Sessions;
  readonly reading: Reading;
}

/** What a mark answers or fails with. */
const outcome = ({ id, sessions, reading }: Marking, calls = first) =>
  markInterrupted(sessions, id, calls, reading).then(String, String);

type Commit = () => Promise<unknown>;

/** The sessions, each of whose commits is sent as `send` has it. */
function committing(sessions: Sessions, send: (commit: Commit) => Promise<unknown>) {
  const connect = async () => {
    const session = await sessions.connect();
    const ask = session.query.bind(session) as (text: string, values?: unknown[]) => Promise<unknown>;
    const query = (text: string, values?: unknown[]) => (text === "COMMIT" ? send(() => ask(text)) : ask(text, values));
    return Object.assign(session, { query });
  };
  return { connect };
}

const lostConnection = () => Object.assign(new Error("The connection was reset"), { code: "ECONNRESET" });

/** Commits the first transaction, whose answer is then lost with the connection, and refuses the next session. */
function losingAnAnswer(sessions: Sessions): Sessions {
  let tries = 0;
  const losing = committing(sessions, async commit => {
    await commit();
    throw lostConnection();
  });
  const connect = () => {
    tries += 1;
    if (tries === 2) {
      return Promise.reject(lostConnection());
    }
    return tries === 1 ? losing.connect() : sessions.connect();
  };
  return { connect };
}

/** A database that has no run. */
function disowning(): Sessions {
  const ignore = () => undefined;
  const query = (command: string) => Promise.resolve({ command, rows: [] });
  const connect = () => Promise.resolve({ query, on: ignore, off: ignore, release: ignore } as unknown as PoolClient);
  return { connect };
}

/** What a mark asks of a database that answers as `db` does, if the runs begin to close at one of the answers. */
async function askedWhileClosing(marking: Marking, closesAt: "mark" | "cancelled", answering = disowning()) {
  const library = DBOSExecutor.globalInstance?.systemDatabase;
  if (!library) {
    throw new Error("The library is not launched");
  }
  const closing = new AbortController();
  const asked: string[] = [];
  const noting =
    <Given extends unknown[], Answer>(what: string, ask: (...given: Given) => Promise<Answer>) =>
    async (...given: Given) => {
      asked.push(what);
      const answer = await ask(...given);
      if (what === closesAt) {
        closing.abort();
      }
      return answer;
    };
  const checkIfCanceled = library.checkIfCanceled.bind(library);
  const getWorkflowOwner = library.getWorkflowOwner.bind(library);
  library.checkIfCanceled = noting("cancelled", checkIfCanceled);
  library.getWorkflowOwner = noting("owner", getWorkflowOwner);
  const sessions = committing(answering, commit => noting("mark", commit)());
  const ended = await outcome({ ...marking, sessions, reading: { ...marking.reading, closing: closing.signal } });
  Object.assign(library, { checkIfCanceled, getWorkflowOwner });
  return { asked, ended };
}

/** What a run can do, by its input. What it answers is noted. */
const scripts: Record<string, (marking: Marking) => Promise<unknown>> = {
  once: outcome,
  longest: marking => outcome(marking, { ...first, path: `0${"/1".repeat(24_998)}/10` }),
  held: async marking => {
    await released(marking.id, marking.database);
    return outcome(marking);
  },
  closingUnowned: async marking => [
    await askedWhileClosing(marking, "mark"),
    await askedWhileClosing(marking, "cancelled"),
  ],
  closingRetried: marking => askedWhileClosing(marking, "cancelled", losingAnAnswer(disowning())),
  twice: async marking => {
    const store = postgresInterruptionStore(marking.db);
    const retried = await outcome({ ...marking, sessions: losingAnAnswer(marking.sessions) });
    const mark = await store.read(marking.id);
    const again = await outcome(marking, later);
    return { retried, mark, again, after: await store.read(marking.id) };
  },
  closing: marking => outcome({ ...marking, reading: { ...marking.reading, closing: AbortSignal.abort() } }),
  disowned: marking => outcome({ ...marking, sessions: disowning() }),
  refused: marking => outcome(marking, { ...first, count: 0 }),
  misplaced: async marking => [
    await outcome(marking, { ...first, path: "0/01" }),
    await outcome(marking, { ...first, path: `0${"/1".repeat(25_000)}` }),
  ],
  elsewhere: async marking => ({
    inStep: await DBOS.runStep(() => outcome(marking), { name: "step" }),
    ofAnother: await outcome({ ...marking, id: "another" }),
    outside: await elsewhere.runInAsyncScope(() => outcome(marking)),
  }),
};

/** The first attempt at a run does as its input says. Any later one waits while the run is held. */
export function bodyOf(database: string): RunBody {
  const db = new Pool({ connectionString: databaseUrl(database) });
  db.on("error", () => undefined);
  const connect = async () => {
    const session = await db.connect();
    // So that a test can hold a mark before it looks at its run, by a lock on this table.
    await session.query("SELECT FROM quasit_run_interruption");
    return session;
  };
  const sessions = { connect };
  return async (id, input, closing) => {
    if ((await executed(database, id)).length > 0) {
      await record(database, id, "taken over");
      await released(id, database);
      return "";
    }
    await record(database, id, "begun");
    const reading = { schedule: { soonMs: [20], slowMs: 20 }, log: () => undefined, closing };
    await record(database, id, JSON.stringify(await scripts[input]?.({ database, id, db, sessions, reading })));
    return "";
  };
}
