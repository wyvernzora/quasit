import type { LogEntry } from "../triggers/run.js";

export interface Releasing {
  /** Whether anything of the run still goes on in this process. */
  readonly isUnderWay: (runId: string) => boolean;
  readonly log: (entry: LogEntry) => void;
}

/** What a launch does for the workflows of its runs, each of which a run keeps busy until all of it has ended. */
export interface Occupying {
  /**
   * Give back the workflows of the runs that have ended, until `stop` is called. That answers once no session is used
   * any more, and waits for no database. `look` says that one may have ended now. One that nobody tells of, such as a
   * run that the library cancelled in its queue, is found a little later.
   */
  readonly keepReleasing: (releasing: Releasing) => { readonly look: () => void; readonly stop: () => Promise<void> };
}
