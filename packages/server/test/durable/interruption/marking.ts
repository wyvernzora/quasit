import { AsyncResource } from "node:async_hooks";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { Pool } from "pg";

import { markInterrupted } from "../../../dist/durable/interruption/mark.js";
import type { Reading } from "../../../dist/durable/patient-read.js";
import type { RunBody } from "../../../dist/durable/workflow.js";
import { postgresInterruptionStore, type FoundInterruption } from "../../../dist/store/interruptions/store.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { executed, record, released } from "../../support/durable/recorded.ts";
import { databaseUrl } from "../../support/store/admin.ts";

export const first: FoundInterruption = { reason: "unanswered_call", position: 3, path: "0/0/1", count: 2 };
const later: FoundInterruption = { reason: "timeout", position: 7, path: "0/2", count: 1 };

/** A context outside any run. */
const elsewhere = new AsyncResource("elsewhere");

interface Marking {
  readonly database: string;
  readonly id: string;
  readonly db: Queryable;
  readonly reading: Reading;
}

/** What a mark answers or fails with. */
const outcome = ({ id, db, reading }: Marking, calls = first) =>
  markInterrupted(db, id, calls, reading).then(String, String);

/** Commits the first statement, whose answer is then lost with the connection. */
function losingAnAnswer(db: Queryable): Queryable {
  let isLost = false;
  return {
    query: async (text, values) => {
      const answer = await db.query(text, values);
      if (!isLost) {
        isLost = true;
        throw Object.assign(new Error("The connection was reset"), { code: "ECONNRESET" });
      }
      return answer;
    },
  };
}

const disowning: Queryable = {
  query: () => Promise.resolve({ rows: [{ owned: false, inserted: false }], rowCount: 1 }),
};

/** What a mark asks of a database that answers as `db` does, if the runs begin to close at one of the answers. */
async function askedWhileClosing(marking: Marking, closesAt: "mark" | "cancelled", answering = disowning) {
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
  const db = { query: noting("mark", () => answering.query("")) };
  const ended = await outcome({ ...marking, db, reading: { ...marking.reading, closing: closing.signal } });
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
  closingRetried: marking => askedWhileClosing(marking, "cancelled", losingAnAnswer(disowning)),
  twice: async marking => {
    const store = postgresInterruptionStore(marking.db);
    const retried = await outcome({ ...marking, db: losingAnAnswer(marking.db) });
    const mark = await store.read(marking.id);
    const again = await outcome(marking, later);
    return { retried, mark, again, after: await store.read(marking.id) };
  },
  closing: marking => outcome({ ...marking, reading: { ...marking.reading, closing: AbortSignal.abort() } }),
  disowned: marking => outcome({ ...marking, db: disowning }),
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
  return async (id, input, closing) => {
    if ((await executed(database, id)).length > 0) {
      await record(database, id, "taken over");
      await released(id, database);
      return "";
    }
    await record(database, id, "begun");
    const reading = { schedule: { soonMs: [20], slowMs: 20 }, log: () => undefined, closing };
    await record(database, id, JSON.stringify(await scripts[input]?.({ database, id, db, reading })));
    return "";
  };
}
