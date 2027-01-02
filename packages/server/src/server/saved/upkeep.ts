import { codes, QuasitError, type TaskDriver } from "@quasit/core";
import type { InferenceDriver } from "@quasit/driver-inference";

import { unbounded } from "../../engine/inference-options.js";
import { gateIds } from "../../saved/activate/decide/gates.js";
import type { LiveInstallation } from "../../saved/install/live.js";
import { isTransient } from "../../saved/prepare/attempt/coordinator.js";
import { unavailableReasons } from "../../saved/prepare/outcome.js";
import { type Rechecking, recheckLive, type RecheckOutcome } from "../../saved/recheck/accept.js";
import type { Queryable } from "../../store/queryable.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import type { LogEntry } from "../log-sink.js";
import { keepLooking } from "../keep-looking.js";

import { liveSettings } from "./context.js";
import type { InstalledContracts } from "./contracts.js";

/** How long after each look in a row that left something to do there is another one. */
export const pausesMs = [1_000, 5_000, 30_000];
/** And how long after each one that follows. */
export const laterMs = 60_000;
/** As long as a check waits for the tools of connections. */
const listingMs = 10_000;

/** Why nothing was accepted that can be so no longer a moment later. To ask again for any other stores ever more. */
const passing = new Set<string>(["busy", "check_failed", ...unavailableReasons.filter(reason => isTransient[reason])]);

const canPass = (outcome: RecheckOutcome) =>
  outcome.state === "changed" ||
  (outcome.state === "refused" && outcome.refusals.some(({ code }) => passing.has(code)));

export const safeCode = (error: unknown) => (error instanceof QuasitError ? error.code : codes.internal);

function linesOf(outcome: RecheckOutcome): readonly LogEntry[] {
  switch (outcome.state) {
    case "accepted":
      return [{ level: "info", msg: "live tasks checked again" }];
    case "unneeded":
      return [];
    case "changed":
      return [{ level: "error", msg: "live task refused", code: outcome.state }];
    case "refused":
      return outcome.refusals.map(({ code, taskId }) => ({
        ...{ level: "error", msg: "live task refused", code },
        ...(taskId !== undefined && { taskId }),
      }));
  }
}

interface Following {
  readonly live: Pick<LiveInstallation, "retry" | "state" | "gates">;
  readonly reads: Queryable;
  readonly inference: TaskDriver & Partial<Pick<InferenceDriver, "setMaxSessions">>;
  readonly contracts: Pick<InstalledContracts, "ask" | "answeringSince">;
  readonly log: (entry: LogEntry) => void;
}

/**
 * Follow what is live: build what could not be built, tell what still cannot be, give the inference driver its limit of
 * sessions, and learn the tools of the connections. All are asked if `checkedId` is not what is live, and else those
 * that did not answer the last time, whoever asked them.
 */
function followerOf({ live, reads, inference, contracts, log }: Following) {
  let told = new Set<string>();
  const tellProblems = () => {
    const problems = live.state().problems;
    for (const { connectionId, code } of problems) {
      if (!told.has(connectionId)) {
        log({ level: "error", msg: "connection not built", connectionId, code });
      }
    }
    told = new Set(problems.map(({ connectionId }) => connectionId));
  };
  return async (checkedId: string, stopping: AbortSignal) => {
    // After what was committed is installed, for which this waits.
    await live.retry();
    const { liveId } = await readHeads(reads);
    const { settings } = await liveSettings(reads);
    inference.setMaxSessions?.(settings.server.maxSessions ?? undefined);
    tellProblems();
    // Neither one that could not be built nor one whose secret has no value.
    const built = settings.connections.filter(({ id }) => !live.gates.isAbsent(gateIds.connection(id)));
    const signal = AbortSignal.any([stopping, AbortSignal.timeout(listingMs)]);
    const asked = built.filter(connection => liveId !== checkedId || !contracts.answeringSince(connection));
    await Promise.all(asked.map(({ id }) => contracts.ask(id, signal)));
    return { liveId, answering: () => built.map(connection => contracts.answeringSince(connection)) };
  };
}

/**
 * Follow what is live, and then have its code checked again where this release prepares it otherwise. In this order,
 * since the check goes by what was learned of the connections, and one that finds nothing wrong is stored for good. The
 * code is due for other settings or another publication, and once a connection answers again. Answers what keeps the
 * check from being made, if that can pass, and whether anything is left to do.
 */
function checkerOf(following: Following, rechecking: Rechecking, onChecked: () => void) {
  const follow = followerOf(following);
  let checked = { liveId: "", answering: [] as readonly (symbol | undefined)[] };
  return async (stopping: AbortSignal) => {
    const { liveId, answering } = await follow(checked.liveId, stopping);
    const before = answering();
    if (liveId !== checked.liveId || before.some(since => since && !checked.answering.includes(since))) {
      stopping.throwIfAborted();
      const outcome = await recheckLive(rechecking, stopping);
      if (canPass(outcome)) {
        return { unchecked: linesOf(outcome), isDone: false };
      }
      linesOf(outcome).forEach(following.log);
      checked = { liveId, answering: before };
      onChecked();
    }
    // The check asks the connections too, and can find that one fails again.
    return { unchecked: [], isDone: answering().every(since => since && checked.answering.includes(since)) };
  };
}

/** Do all of this at the start and whenever woken, and again after a pause for as long as something is left to do. */
export function keepUp(following: Following, rechecking: Rechecking) {
  const { promise: firstChecked, resolve } = Promise.withResolvers<undefined>();
  const check = checkerOf(following, rechecking, () => {
    resolve(undefined);
  });
  let looks = 0;
  let isTold = false;
  const { look, stop } = keepLooking(async stopping => {
    const isLate = looks >= pausesMs.length;
    const pauseMs = pausesMs[looks] ?? laterMs;
    looks += 1;
    const { unchecked, isDone } = await check(stopping).catch((error: unknown) => ({
      unchecked: [{ level: "error", msg: "live tasks not checked", code: safeCode(error) }],
      isDone: false,
    }));
    if (isLate && !stopping.aborted) {
      resolve(undefined);
      if (!isTold) {
        unchecked.forEach(following.log);
      }
      // Not if it was woken meanwhile: what comes of that is told too.
      isTold = looks > 0 && unchecked.length > 0;
    }
    return isDone ? unbounded : pauseMs;
  });
  return {
    /** Do it again from the start, now or once what is under way has ended. */
    wake: () => {
      looks = 0;
      isTold = false;
      look();
    },
    /** Resolves once a check of the live code has come to an answer, or has failed for half a minute. */
    firstChecked,
    /** Resolves once nothing of it goes on. */
    close: stop,
  };
}
