import { requestSender } from "@quasit/connections";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { unbounded } from "../../engine/inference-options.js";
import { preparingSaved, type SavedPreparingHost } from "../../saved/host/prepare.js";
import { holdForCancel } from "../../saved/occupancy/cancel.js";
import { keepReleasing } from "../../saved/occupancy/release.js";
import { takeOver } from "../../saved/occupancy/take-over.js";
import { logSink } from "../../server/log-sink.js";
import type { CloseResult } from "../closing.js";
import { type Evaluating, evaluatingBody } from "../evaluation.js";
import { type LibraryOptions, runQueue, testQueue } from "../library.js";
import { type DurableRuns, openDurableRuns } from "../runs.js";
import type { Occupying } from "../occupying.js";
import type { StartUpOptions } from "../start-up/decision.js";

import { type PreparingHost, preparingOn } from "./prepare.js";

type RunningHost = Pick<Evaluating, "keys" | "db" | "log" | "schedule">;

/** What the runs are carried out with. None of it says what a run may do or use: that is in its envelope. */
export interface DurableHost extends Omit<PreparingHost, "driver" | "sender">, RunningHost {}

/** As `DurableHost`, for runs of saved tasks, whose arguments say it. */
export interface SavedDurableHost extends Omit<SavedPreparingHost, "driver" | "sender">, RunningHost {
  /** Called, and never waited for, when a run may have ended: an attempt at one has, or its cancellation was decided. */
  readonly onEnded?: () => void;
}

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
export const openDurableHost = (
  host: DurableHost,
  options: LibraryOptions & StartUpOptions,
  replaced?: Partial<typeof opening>,
) => openHost(host, opened => preparingOn({ ...host, ...opened }), options, replaced);

/** As `openDurableHost`, for the live runs and the tests of saved tasks, each resumed from its argument. */
export function openSavedHost(
  host: SavedDurableHost,
  options: LibraryOptions & StartUpOptions,
  replaced?: Partial<typeof opening>,
) {
  const { sessions } = host.changes;
  const occupying: Occupying = {
    holdForCancel,
    takeOver: epoch => takeOver(sessions, epoch),
    keepReleasing: releasing => {
      const { look, stop } = keepReleasing(sessions, releasing);
      const lookToo = () => {
        look();
        // What it throws is its own, and nothing of the runs may end by it.
        void Promise.resolve()
          .then(host.onEnded)
          .catch(() => undefined);
      };
      return { look: lookToo, stop };
    },
  };
  const settings = { ...options, queues: [runQueue, testQueue], occupying };
  return openHost(host, opened => preparingSaved({ ...host, ...opened }), settings, replaced);
}

async function openHost(
  { keys, db, changes, log, schedule }: DurableHost | SavedDurableHost,
  prepareOn: (opened: Pick<PreparingHost, "driver" | "sender">) => Evaluating["prepare"],
  options: LibraryOptions & StartUpOptions & { readonly occupying?: Occupying },
  replaced: Partial<typeof opening> = {},
): Promise<DurableRuns> {
  const open = { ...opening, ...replaced };
  const driver = open.sandboxes();
  const sender = open.sender();
  const closeOwn = async () => {
    await Promise.all([driver.close(), sender.close()]);
  };
  const prepare = prepareOn({ driver, sender });
  const body = evaluatingBody({ keys, db, sessions: changes.sessions, prepare, log, ...(schedule && { schedule }) });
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
