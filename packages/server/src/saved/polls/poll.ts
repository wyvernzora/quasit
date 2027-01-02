import type { Json } from "@quasit/core";

import type { PollOwner } from "../../durable/changes/owner.js";
import type { Queue } from "../../server/one-at-a-time.js";
import type { LeaseAcquisition } from "../../store/leases/acquisition.js";
import type { Present } from "../../store/polls/live.js";
import type { PollRequest } from "../../store/polls/reserve.js";
import type { Queryable } from "../../store/queryable.js";
import type { PollResult } from "../../triggers/progress/outcome.js";
import type { LogEntry } from "../../server/log-sink.js";
import type { CarryingHost } from "../host/carried.js";
import type { Requesting } from "../start/request.js";
import type { Admitting } from "../start/start.js";

import type { PolledSource, PolledAutomation } from "./polled.js";
import type { Reservation } from "./reserve.js";

/** What polls are carried out with. The transactions are those of the session with the server's lock. */
export interface PollHost extends Admitting, CarryingHost, Pick<Requesting, "transact"> {
  /** The saved versions of one source can take as much memory as the largest ones may, so no two are read at once. */
  readonly loading: Queue;
  /** Never throws. */
  readonly log: (entry: LogEntry) => void;
  /** Called after a poll that failed or was refused. */
  readonly onFailure?: () => void;
  /** Aborts once no poll can be decided here any more, or whoever closes them waits no longer. */
  readonly over: AbortSignal;
}

/** A poll as it is asked for, by a timer or by a command. */
export interface AskedPoll extends PollRequest {
  /** Who sent the command, which is kept beside the run that the poll starts and told nowhere else. */
  readonly actor?: string;
  /** In place of `reservePoll`, for a command whose receipt is stored in the same transaction. */
  readonly reserve?: (session: Queryable, request: PollRequest, present: Present) => Promise<Reservation>;
}

export interface Reserved {
  readonly owner: PollOwner;
  readonly cursor?: Json;
  readonly source: PolledSource;
}

/** One poll that was reserved here, and that nobody else carries out. */
export interface Poll extends Reserved {
  readonly host: PollHost;
  readonly request: AskedPoll;
  readonly automation: PolledAutomation;
  /** Of the run that takes what the source returns. It is the same at each try, so there is never a second. */
  readonly runId: string;
  /** Aborts when the poll is to stop. */
  readonly stopping: AbortSignal;
}

/** What is known of the source, whose leases go to the run. */
export interface SourceEnd {
  readonly result: PollResult;
  readonly leases: readonly LeaseAcquisition[];
  /** What the source needs was replaced under it, which is no failure of it. */
  readonly isSuperseded?: boolean;
}

/** What is told of a run and of a source that this poll has. */
export const originOf = ({ owner }: Pick<Poll, "owner">) => (owner.origin === "timer" ? "trigger" : "request");
