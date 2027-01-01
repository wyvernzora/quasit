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
export interface DurableHost extends Omit<PreparingHost, "driver">, Pick<Evaluating, "db" | "log" | "schedule"> {}

/** What the host opens and closes. */
const opening = {
  runs: openDurableRuns,
  sandboxes: () => createTypeScriptDriver({ timeoutMs: unbounded }),
};

/**
 * Open the durable runs of a database, each resumed from its envelope, its stored tasks and its journal alone. The
 * close also ends the sandboxes, once the runs have stopped or its grace is over. `replaced` is for tests.
 */
export async function openDurableHost(
  { db, log, schedule, ...host }: DurableHost,
  options: LibraryOptions & StartUpOptions,
  replaced: Partial<typeof opening> = {},
): Promise<DurableRuns> {
  const open = { ...opening, ...replaced };
  const driver = open.sandboxes();
  const prepare = preparingOn({ ...host, driver });
  const body = evaluatingBody({ keys: host.keys, db, prepare, log, ...(schedule && { schedule }) });
  try {
    const runs = await open.runs({ ...options, body, log: logSink(log) });
    let closing: Promise<CloseResult> | undefined;
    const close = (graceMs: number) => {
      const closed = runs.close(graceMs);
      return (closing ??= closed.finally(() => driver.close()));
    };
    return { ...runs, close };
  } catch (error) {
    await driver.close();
    throw error;
  }
}
