import { requestSender } from "@quasit/connections";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { unbounded } from "../../engine/open.js";
import { logSink } from "../../server/log-sink.js";
import type { CloseResult } from "../closing.js";
import { type Evaluating, evaluatingBody } from "../evaluation.js";
import type { LibraryOptions } from "../library.js";
import { type DurableRuns, openDurableRuns } from "../runs.js";
import type { StartUpOptions } from "../start-up/decision.js";

import { type PreparingHost, preparingOn } from "./prepare.js";

/** What the runs are carried out with. None of it says what a run may do or use: that is in its envelope. */
export interface DurableHost extends Omit<PreparingHost, "driver" | "sender">, Pick<Evaluating, "log" | "schedule"> {}

/** What the host opens and closes. */
const opening = {
  runs: openDurableRuns,
  sandboxes: () => createTypeScriptDriver({ timeoutMs: unbounded }),
  /** What sends the requests to models. */
  sender: requestSender,
};

/**
 * Open the durable runs of a database, each resumed from its envelope, its stored tasks and its journal alone. The
 * close also ends the sandboxes and the connections to models, once the runs have stopped or its grace is over. The
 * inference driver stays open, and whoever opened it closes it after that. `replaced` is for tests.
 */
export async function openDurableHost(
  { log, schedule, ...host }: DurableHost,
  options: LibraryOptions & StartUpOptions,
  replaced: Partial<typeof opening> = {},
): Promise<DurableRuns> {
  const open = { ...opening, ...replaced };
  const driver = open.sandboxes();
  const sender = open.sender();
  const closeOwn = async () => {
    await Promise.all([driver.close(), sender.close()]);
  };
  const prepare = preparingOn({ ...host, driver, sender });
  const body = evaluatingBody({ keys: host.keys, db: host.db, prepare, log, ...(schedule && { schedule }) });
  try {
    const runs = await open.runs({ ...options, body, log: logSink(log) });
    let closing: Promise<CloseResult> | undefined;
    const close = (graceMs: number) => {
      const closed = runs.close(graceMs);
      return (closing ??= closed.finally(closeOwn));
    };
    return { ...runs, close };
  } catch (error) {
    await closeOwn();
    throw error;
  }
}
