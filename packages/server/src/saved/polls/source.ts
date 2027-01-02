import { codes, evaluateRun, type Journal, type JsonObject, QuasitError } from "@quasit/core";

import { type ChangeOwner, holdOwner } from "../../durable/changes/owner.js";
import { PollSupersededError } from "../../durable/discovery/sending/hold.js";
import type { LoadedRun } from "../../durable/evaluation.js";
import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import { type Conditions, settle } from "../../durable/host/attempt.js";
import { momentNow, type RunClock, runClock, type RunTimes, timeOver } from "../../durable/host/clock.js";
import { checkInTime } from "../../durable/host/ownership.js";
import { checkPatiently, readSchedule } from "../../durable/patient-read.js";
import { privateOperations } from "../../durable/private/operations.js";
import { safeFailure } from "../../durable/safe-failure.js";
import { holdPoll } from "../../store/polls/hold.js";
import type { PollResult } from "../../triggers/progress/outcome.js";
import { carriedOut } from "../host/carried.js";
import { readSaved } from "../host/reading.js";
import { savedEnvelope } from "../load/envelope.js";
import { loadRun } from "../load/run.js";
import { bodyOf } from "../start/argument.js";
import { RefusedStart } from "../start/refused.js";

import { originOf, type Poll, type SourceEnd } from "./poll.js";

/** The poll has one line of its own. */
const quietly = { schedule: readSchedule, log: () => undefined };

/** What the source is carried out by, as a run would be that is given the settings and the cursor. */
function bodyFor(poll: Poll) {
  const { host, source, cursor } = poll;
  const { root, settings, allowed } = source;
  const input = { settings, ...(cursor !== undefined && { cursor }) };
  const given = {
    root,
    origin: originOf(poll),
    start: { kind: "request" },
    automation: null,
    actor: null,
    input,
  } as const;
  return bodyOf(host, { ...allowed, given });
}

/** The time of its limits, from now on, which no change of the system clock moves. */
function clockFor({ source: { contract } }: Poll, hostMs: number) {
  const moment = momentNow();
  const time = { claimedAt: moment.wallMs, capAt: moment.wallMs + hostMs };
  return runClock(time, { hostMs, rootTaskMs: contract.limits.timeoutMs ?? hostMs }, undefined, moment);
}

/** Read its tasks as a run does. Once the poll is to stop or its time is over no other read begins. */
async function loadedFor({ host, owner, stopping }: Poll, body: SavedRunBody, clock: RunClock) {
  const over = new AbortController();
  const callOff = clock.onEnd(() => {
    over.abort(timeOver());
  });
  const closing = AbortSignal.any([stopping, over.signal]);
  // Each request and each change asks for the reservation, and nothing was made yet.
  const refuse = () => Promise.resolve();
  const reader = { id: owner.id, reads: host.loading, reading: { ...quietly, closing }, refuse };
  try {
    return await readSaved(reader, () => loadRun(host, body));
  } catch (error) {
    // A pause ends by an error that does not say why.
    closing.throwIfAborted();
    throw error;
  } finally {
    callOff();
  }
}

/** Keeps nothing: what was done once is never answered from here, since nobody evaluates a source again. */
const forgetful = (now: () => number): Journal => ({
  saved: new Map(),
  name: () => "",
  record: async (_position, _name, _step, write) => {
    const at = now();
    return { ...(await write(at)), at };
  },
});

/** What holds for the source, which nothing parks or fences: whatever cuts it off ends it for good. */
function conditionsOf({ host, owner, stopping }: Poll, clock: RunClock, late: Conditions["late"]): Conditions {
  const never = new AbortController().signal;
  const stands = (closing: AbortSignal) => {
    const asked = checkPatiently(owner.id, () => holdOwner(host.db, owner, holdPoll), { ...quietly, closing });
    // Nobody waits for it any more once the poll stops, but it still has a session.
    late.add(asked);
    return asked;
  };
  return {
    ...{ clock, stopping, closing: never, late },
    checkOwner: signal => checkInTime(stands, { clock, signal }),
    park: () => Promise.reject(new QuasitError(codes.internal, "A poll is never left to the next launch")),
    fence: { isClosed: () => false, refuse: () => undefined, close: () => undefined, decided: never },
  };
}

interface Evaluating {
  readonly body: SavedRunBody;
  readonly clock: RunClock & RunTimes;
  readonly conditions: Conditions;
  readonly onFailure: (error: unknown) => void;
}

async function evaluated(tasks: LoadedRun, { body, clock, conditions, onFailure }: Evaluating) {
  const { task, input, limits } = savedEnvelope(body, null);
  const { now, endsAt, deadlineAt } = clock;
  const listing = await tasks.discover(conditions);
  const attempt = { ...conditions, operations: privateOperations(now), handedOff: new Set<string>() };
  const evaluate: Parameters<typeof settle>[0] = (signal, stop) => {
    const host = { ...tasks.hostOf(listing, { ...attempt, stop }), tasks: tasks.tasks, limits };
    const handle = evaluateRun(host, { task, input, signal, deadlineAt, clock: { now, endsAt } }, forgetful(now));
    handle.response.catch((error: unknown) => {
      // Else this only says that it was stopped, and not why.
      if (!signal.aborted) {
        onFailure(error);
      }
    });
    return handle;
  };
  return settle(evaluate, { stopping: conditions.stopping, revoke: () => undefined });
}

const resultOf = ({ items, cursor }: JsonObject): PollResult =>
  Array.isArray(items)
    ? { kind: "returned", items, ...(cursor !== undefined && { cursor }) }
    : { kind: "failed", error: codes.invalid };

const failedWith = (error: unknown): SourceEnd => ({
  result: { kind: "failed", error: error instanceof RefusedStart ? codes.invalid : safeFailure(error).code },
  leases: [],
  isSuperseded: error instanceof PollSupersededError,
});

/** Carry the source out by the same guards as a run, but with the poll as its owner and with nothing kept of it. */
async function returned(poll: Poll, { late, onFailure }: Pick<Conditions, "late"> & Pick<Evaluating, "onFailure">) {
  const { host, owner, stopping } = poll;
  stopping.throwIfAborted();
  const body = bodyFor(poll);
  const clock = clockFor(poll, body.limits.timeoutMs);
  const saved = await loadedFor(poll, body, clock);
  const guarded = { ...host, changes: { ...host.changes, holdReservation: holdPoll } };
  const reading = { ...quietly, closing: stopping };
  const execution = { owner: (): ChangeOwner => owner, body, test: undefined, reading };
  const { leases, ...tasks } = carriedOut(guarded, execution, saved);
  const conditions = conditionsOf(poll, clock, late);
  const output = await evaluated(tasks, { body, clock, conditions, onFailure });
  return { result: resultOf(output), leases: leases() };
}

/**
 * Carry out the source of a poll that was just reserved. Resolves once nothing of it goes on any more. `onFailure` gets
 * its failure as soon as that is known.
 */
export async function sourceEnd(poll: Poll, onFailure: (end: SourceEnd) => void): Promise<SourceEnd> {
  const late: Conditions["late"] = new Set();
  const tell = (error: unknown) => {
    const end = failedWith(error);
    onFailure(end);
    return end;
  };
  try {
    return await returned(poll, { late, onFailure: tell });
  } catch (error) {
    return tell(error);
  } finally {
    await Promise.allSettled(late);
  }
}
