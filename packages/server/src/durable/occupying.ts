import type { Queryable } from "../store/queryable.js";
import type { LogEntry } from "../server/log-sink.js";

export interface Releasing {
  /** Whether anything of the run still goes on in this process. */
  readonly isUnderWay: (runId: string) => boolean;
  readonly log: (entry: LogEntry) => void;
}

/** What a launch does for the automations of its runs, each of which a run keeps busy until all of it has ended. */
export interface Occupying {
  /**
   * Called before the library is launched or its runs are held, when nothing of an earlier process goes on any more.
   * After it, the runs that occupy an automation are the unfinished ones of this epoch that ever did, also if a launch
   * of another epoch had given their automations back. Each waits in the queue, where the launch puts those that had
   * begun.
   */
  readonly takeOver: (epoch: string) => Promise<void>;
  /**
   * Lock the automation of a run that is to be cancelled, for the rest of the transaction and before the run is locked.
   * Answers what says there, in the same transaction, that the run only ends what it had begun from now on. Undefined
   * if it does not run in an automation.
   */
  readonly holdForCancel: (session: Queryable, runId: string) => Promise<(() => Promise<unknown>) | undefined>;
  /**
   * Give back the automations of the runs that have ended, until `stop` is called. That answers once no session is used
   * any more, and waits for no database. `look` says that one may have ended now. One that nobody tells of, such as a
   * run that the library cancelled in its queue, is found a little later.
   */
  readonly keepReleasing: (releasing: Releasing) => { readonly look: () => void; readonly stop: () => Promise<void> };
}
