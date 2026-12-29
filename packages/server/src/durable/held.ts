import { closeOnce } from "./closing.js";
import { cancelRun, listOtherEpochs, listRuns } from "./records.js";
import type { DurableRuns } from "./runs.js";
import type { RunsDatabase } from "./start-up/database.js";
import { type Hold, holdReasons } from "./start-up/decision.js";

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
  const { refuseClosed, close } = closeOnce(() => database.close().then(release));
  const refuse = () => {
    refuseClosed();
    throw new Error(refusal(hold));
  };
  return {
    state: { status: "held", ...hold },
    ready: () => undefined,
    start: () => Promise.resolve().then(refuse),
    result: () => Promise.resolve().then(refuse),
    async list(filter) {
      refuseClosed();
      return listRuns(client, filter);
    },
    async listOtherEpochs() {
      refuseClosed();
      return listOtherEpochs(client, epoch);
    },
    async cancel(id) {
      refuseClosed();
      return cancelRun(client, id);
    },
    close,
  };
}

function refusal({ reason, runs }: Hold) {
  const concerned = runs.length > 0 ? ` (${runs.join(", ")})` : "";
  return `The durable runs are held: ${holdReasons[reason]}${concerned}`;
}
