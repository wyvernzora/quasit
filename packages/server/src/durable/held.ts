import { setTimeout as sleep } from "node:timers/promises";

import { closeOnce } from "./closing.js";
import { timedGraceMs } from "./library.js";
import { cancelRun, listOtherEpochs, listRuns } from "./records.js";
import type { DurableRuns } from "./runs.js";
import type { RunsDatabase } from "./start-up/database.js";
import { type Hold, holdReasons } from "./start-up/decision.js";
import { forgetLaunches } from "./start-up/launches.js";

interface Holding {
  readonly database: RunsDatabase;
  readonly epoch: string;
  readonly hold: Hold;
  /** Called once the process may open durable runs again. */
  readonly release: () => void;
}

/** The runs as the database has them, with the library not launched. */
export function heldRuns({ database, epoch, hold, release }: Holding): DurableRuns {
  const { client } = database;
  /** Settles once every call accepted so far has. */
  let accepted = Promise.resolve();
  const { refuseClosed, close } = closeOnce(async graceMs => {
    // The library tries a database that is away again for ever, so a call may never settle.
    await Promise.race([accepted, sleep(timedGraceMs(graceMs), undefined, { ref: false })]);
    // Closing is no sign that the runs are safe to launch, so the marks of the failed launches stay.
    await database.close();
    release();
  });
  const accept = <Answer>(call: () => Promise<Answer>) => {
    refuseClosed();
    const answer = call();
    accepted = Promise.allSettled([accepted, answer]).then(() => undefined);
    return answer;
  };
  const refuse = () => {
    refuseClosed();
    throw new Error(refusal(hold));
  };
  return {
    state: { status: "held", ...hold },
    ready: () => undefined,
    start: () => Promise.resolve().then(refuse),
    result: () => Promise.resolve().then(refuse),
    list: async filter => accept(() => listRuns(client, filter)),
    listOtherEpochs: async () => accept(() => listOtherEpochs(client, epoch)),
    cancel: async id => accept(() => cancelHeldRun(database, id)),
    close,
  };
}

async function cancelHeldRun(database: RunsDatabase, id: string) {
  const run = await cancelRun(database.client, id);
  if (run?.status === "CANCELLED") {
    // What may have made the launches fail is gone, so the next one gets to try again.
    await forgetLaunches(database);
  }
  return run;
}

function refusal({ reason, runs }: Hold) {
  const concerned = runs.length > 0 ? ` (${runs.join(", ")})` : "";
  return `The durable runs are held: ${holdReasons[reason]}${concerned}`;
}
