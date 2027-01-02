import { codes, QuasitError } from "@quasit/core";

import { localPrincipal } from "../../api/guard.js";
import { type SavedApi, savedApi } from "../../api/saved/app.js";
import { inTransaction, type Transaction } from "../../durable/admission/transaction.js";
import type { CloseResult } from "../../durable/closing.js";
import type { GuardedInstallation } from "../../durable/discovery/sending/drivers.js";
import type { RunsState } from "../../durable/runs.js";

import { closeOf, type Opened } from "./close.js";
import { checkedConfig, type SavedServerConfig } from "./config.js";
import { openChecks, type Opening, openRuns, openStored, openUnattended, part, Standing } from "./parts.js";
import { askedPolls } from "./polling.js";
import { admittingOf, servicesOf } from "./services.js";
import { keepUp } from "./upkeep.js";

export interface SavedServer {
  /** The operations on saved tasks, which answer `unavailable` once the server closes. */
  readonly api: SavedApi;
  /** Whether runs are carried out, or why not. Without them nothing can be started. */
  readonly runs: RunsState;
  /** Resolves if the lock is lost, once the close that this brings about has begun. Another server can have it then. */
  readonly lost: Promise<void>;
  /**
   * Close everything, once. The first call gives the runs the grace, and a second one ends that. Whoever serves `api`
   * stops to do so before. `abandoned` says that some of a run still goes on, for which the process has to end.
   */
  readonly close: () => Promise<CloseResult>;
}

/** What is live, of which each change that has committed is told to `onCommitted`. */
function followed(live: GuardedInstallation, onCommitted: () => void) {
  const close: GuardedInstallation["gates"]["close"] = (generation, affected) => {
    const outcome = live.gates.close(generation, affected);
    const committed = () => {
      outcome.committed();
      onCommitted();
    };
    return { ...outcome, committed };
  };
  return {
    gates: { ...live.gates, close },
    state: () => live.state(),
    prepare: (gates: readonly string[]) => live.prepare(gates),
  };
}

/** Have all that goes by what is live look at it again. */
function lookAgain({ providers, upkeep, schedules, telling, polls }: Partial<Opened>) {
  providers?.look();
  upkeep?.wake();
  schedules?.look();
  telling?.look();
  polls?.look();
}

async function openParts(opening: Opening) {
  const { config, standing, opened } = opening;
  const stored = await openStored(opening);
  const { stores, sessions, sealed, installationId, live, inference } = stored;
  const { decide } = stores;
  const { reads, library: client } = sessions;
  const { log } = config;
  const { rules, checks, contracts, operating } = await openChecks(opening, stored);
  const runs = await openRuns(opening, stored);
  const transact = <Result>(work: (transaction: Transaction) => Promise<Result>) =>
    inTransaction({ client, decide }, work);
  const asked: typeof transact = async work => {
    if (!standing.isReady() || runs.state.status === "held") {
      throw new QuasitError(codes.unavailable, "No run can be started now");
    }
    return transact(work);
  };
  const admitting = admittingOf(config, reads, live, { rules, contracts });
  const followedLive = followed(live, () => {
    lookAgain(opened);
  });
  const services = servicesOf({
    ...{ config, installationId, decide, sessions, sealed, rules, operating, checks, contracts, admitting, inference },
    ...{ live: followedLive, isReady: () => standing.isReady(), runsState: runs.state, transact: asked },
    notices: { blockers: failure => opened.telling?.blockers(failure) },
    polls: askedPolls(() => opened.polls?.now(), transact),
  });
  const rechecking = { decide, reads, rules, checks: checks.selections, actor: localPrincipal };
  const { firstChecked } = await part(opening, "upkeep", "The live tasks could not be looked after", () =>
    keepUp({ live, reads, inference, contracts, log }, rechecking),
  );
  await openUnattended(opening, stored, { runs, scheduling: { ...admitting, transact, log }, firstChecked });
  standing.requireLock();
  runs.ready();
  standing.isOpen = true;
  return { api: savedApi(services), runs: runs.state, lost: stores.lost };
}

/**
 * Open all that serves saved tasks, on a database that no other server has: what is stored, what is live, the checks,
 * the runs and the operations. It rejects only for a wrong configuration, for the database, its lock or the inference
 * driver when they cannot be had, and for live settings that are damaged. What is wrong with a task or a connection is
 * told by the log and the API.
 */
export async function openSavedServer(given: SavedServerConfig): Promise<SavedServer> {
  const config = await checkedConfig(given);
  const standing = new Standing();
  const opening: Opening = { given, config, standing, opened: {} };
  const { close, closeNow } = closeOf(opening.opened, standing.closing, config.graceMs);
  try {
    const { lost, ...served } = await openParts(opening);
    return {
      ...served,
      lost: lost.then(() => {
        // Another server may have the lock now, and with it the runs.
        void closeNow().catch(() => undefined);
      }),
      close,
    };
  } catch (error) {
    given.onFailure?.(error);
    await closeNow().catch(() => undefined);
    throw error;
  }
}
