import { DBOS } from "@dbos-inc/dbos-sdk";

import { codes, QuasitError } from "@quasit/core";

import { installGuarded } from "../../durable/discovery/sending/drivers.js";
import { openSealedReads } from "../../durable/history/read-pool.js";
import { openSavedHost } from "../../durable/host/open.js";
import { engineEpoch } from "../../durable/library.js";
import type { DurableRuns } from "../../durable/runs.js";
import { inferenceOptions } from "../../engine/inference-options.js";
import { keepTelling } from "../../runs/notices/telling.js";
import { openSavedChecks } from "../../saved/check/open.js";
import { keepCollecting } from "../../saved/collection/keep.js";
import { keepExpiring } from "../../saved/expiry/expiring.js";
import { TaskPreparer } from "../../saved/prepare/worker/preparer.js";
import { openSchedules } from "../../saved/schedules/open.js";
import type { Scheduling } from "../../saved/schedules/slot.js";
import { notificationOf } from "../../saved/start/notification.js";
import { openPostgres } from "../../store/open/postgres.js";
import { oneAtATime } from "../one-at-a-time.js";
import { stage } from "../stages.js";

import type { Opened } from "./close.js";
import type { CheckedConfig, SavedServerConfig } from "./config.js";
import { builtins, contextsOf } from "./context.js";
import { InstalledContracts } from "./contracts.js";
import { openSessions, storedInstallation } from "./database.js";
import { keepPolling } from "./polling.js";
import { keepProviding } from "./providers.js";
import { allowed, sealedSessions } from "./services.js";
import { ownTools } from "./tools.js";
import { safeCode } from "./upkeep.js";

/** What the lock and the phase of the server let be done. */
export class Standing {
  isOpen = false;
  isLost = false;
  /** Aborts as the first thing of every close. */
  readonly closing = new AbortController();

  requireLock() {
    if (this.isLost) {
      throw new QuasitError(codes.unavailable, "Lost the database lock");
    }
  }

  isReady() {
    return this.isOpen && !this.isLost && !this.closing.signal.aborted;
  }
}

/** Callers who wait for each other, where the process itself would answer that it is busy. */
function inTurns(preparer: TaskPreparer): Pick<TaskPreparer, "prepare" | "check"> {
  const turns = oneAtATime();
  return {
    prepare: request => turns.run(() => preparer.prepare(request)),
    check: job => turns.run(() => preparer.check(job)),
  };
}

export interface Opening {
  readonly given: SavedServerConfig;
  readonly config: CheckedConfig;
  readonly standing: Standing;
  /** What is open, as it comes to be there. */
  readonly opened: Partial<Opened>;
}

/** Open one part that the close then knows of, or fail as `failure` if the lock is gone or the part cannot be had. */
export async function part<Name extends keyof Opened, Part extends Opened[Name]>(
  { standing, opened }: Opening,
  name: Name,
  failure: string,
  open: () => Part | Promise<Part>,
): Promise<Part> {
  const one = await stage(failure, () => {
    standing.requireLock();
    return open();
  });
  opened[name] = one;
  return one;
}

/** The database with its installation, and what is live there. */
export async function openStored(opening: Opening) {
  const { given, config, standing } = opening;
  const stores = await part(opening, "stores", "The database could not be opened", () => openPostgres(given.url));
  void stores.lost.then(() => {
    standing.isLost = true;
    config.log({ level: "error", msg: "database lost" });
    given.onLost?.();
  });
  const sessions = await part(opening, "sessions", "The sessions could not be opened", () =>
    openSessions(given.url, config.log),
  );
  const sealed = await part(opening, "sealed", "The reads of sealed records could not be opened", () =>
    openSealedReads({ url: given.url, sessions: sealedSessions, log: config.log }),
  );
  const { installationId } = await stage("The installation could not be opened", () => storedInstallation(stores));
  const { decide } = stores;
  const { secretsOf } = config;
  const live = await part(opening, "live", "What is live could not be read", () =>
    installGuarded({ decide, secretsOf }),
  );
  const inference = await part(opening, "inference", "The inference driver could not be opened", () =>
    given.inference(inferenceOptions(live.openedWith.server.maxSessions ?? undefined)),
  );
  // Before any run is taken up, which would fail without its model.
  await part(opening, "providers", "The model providers could not be read", () =>
    keepProviding({ reads: { decide, secretsOf }, inference, log: config.log }),
  );
  return { stores, sessions, sealed, installationId, live, inference };
}

type Stored = Awaited<ReturnType<typeof openStored>>;

/** What checks the tasks that are saved and the settings that are changed, and what both go by. */
export async function openChecks(opening: Opening, { stores: { decide }, sessions: { reads }, live }: Stored) {
  const { config, standing } = opening;
  const { log } = config;
  const contracts = new InstalledContracts(live, log, standing.closing.signal);
  const contexts = contextsOf(contracts);
  const rules = { mayCheck: allowed, contextOf: contexts.ofLive };
  const preparer = await part(opening, "preparer", "The checker could not be opened", () => new TaskPreparer());
  const tasks = inTurns(preparer);
  const onFailure = (cause: unknown) => {
    // A check that the close ends is made by the next server.
    if (!standing.closing.signal.aborted) {
      log({ level: "error", msg: "saved tasks not checked", code: safeCode(cause) });
    }
  };
  const checks = await part(opening, "checks", "The checks could not be opened", () =>
    openSavedChecks({ decide, reads, rules, tasks, contracts, onFailure }),
  );
  const operating = { contextOf: contexts.under, contracts, check: tasks.check };
  return { contracts, rules, checks, operating };
}

/** What the server has for all that it carries out, a run or the source of a poll. */
const carryingOf = ({ keys, log }: CheckedConfig, { stores, sessions, live, inference }: Stored) => ({
  ...{ keys, log, inference, connections: live, tools: ownTools },
  ...{ db: sessions.reads, changes: { sessions: sessions.changes }, keyValues: stores.keyValues },
});

/** The runs of what is stored, none of which begins yet. */
export async function openRuns(opening: Opening, stored: Stored) {
  const { given, config, opened } = opening;
  const { log } = config;
  const host = { ...carryingOf(config, stored), onEnded: () => opened.telling?.look() };
  const options = { url: given.url, epoch: engineEpoch, ...(given.hold && { hold: true }) };
  const runs = await part(opening, "runs", "The runs could not be opened", () => openSavedHost(host, options));
  if (runs.state.status === "held") {
    log({ level: "warn", msg: "runs held", reason: runs.state.reason, runs: runs.state.runs.length });
  }
  return runs;
}

interface Unattended {
  readonly runs: Pick<DurableRuns, "state" | "isUnderWay">;
  readonly scheduling: Scheduling;
  /** Resolves once a check of the live code has come to an answer, or has failed for half a minute. */
  readonly firstChecked: Promise<unknown>;
}

/**
 * Open what the server does without being asked. While the runs are held that is only to delete what nothing needs,
 * since all else starts a run, tells of one or needs the library to be launched.
 */
export async function openUnattended(opening: Opening, stored: Stored, { runs, scheduling, firstChecked }: Unattended) {
  const { config, standing, opened } = opening;
  const { sealed } = stored;
  const { changes } = stored.sessions;
  const { log } = scheduling;
  await part(opening, "collecting", "The collection could not be opened", () => keepCollecting(changes, log));
  if (runs.state.status === "held") {
    return;
  }
  const telling = { ...scheduling, library: sealed, prepare: notificationOf(scheduling) };
  await part(opening, "telling", "The notices could not be opened", () =>
    keepTelling({ ...telling, builtins: () => Promise.resolve(builtins) }),
  );
  const { isUnderWay } = runs;
  await part(opening, "expiring", "The deletion of old runs could not be opened", () =>
    keepExpiring({ sessions: changes, library: DBOS, isUnderWay, log }),
  );
  // Before that what is live can be refused as not checked, and what a schedule starts is then refused for good.
  void firstChecked.then(() => {
    if (!standing.closing.signal.aborted) {
      const starting = { ...scheduling, onFailure: () => opened.telling?.ask() };
      opened.schedules = openSchedules(starting);
      opened.polls = keepPolling({ ...carryingOf(config, stored), ...starting }, stored.stores.lost);
    }
  });
}
