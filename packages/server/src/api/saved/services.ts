import type { SavedWorkspace, ToolList } from "@quasit/api/internal";
import type { ModelProvider } from "@quasit/driver-inference";

import type { Asking, askToCancel } from "../../durable/cancellation/request.js";
import type { ClassifiedListQuery, listClassifiedRuns } from "../../durable/history/summary/list.js";
import type { ClassifiedStatsQuery, readClassifiedStats } from "../../durable/history/summary/stats.js";
import type { SealedReads } from "../../durable/history/read-pool.js";
import type { runTreeReader } from "../../durable/history/tree/read.js";
import type { keepTelling } from "../../runs/notices/telling.js";
import type { Operating } from "../../saved/activate/selection.js";
import type { CheckRules } from "../../saved/check/rules.js";
import type { SelectionChecks } from "../../saved/check/selection/checks.js";
import type { BodyReader } from "../../saved/input/reader.js";
import type { LiveInstallation } from "../../saved/install/live.js";
import type { Polls } from "../../saved/polls/timed.js";
import type { SavedRunReader } from "../../saved/read/reader.js";
import type { Reviewing } from "../../saved/review/reviewing.js";
import type { Saving } from "../../saved/save/selection.js";
import type { testResultReader } from "../../saved/tested/result.js";
import type { Requesting } from "../../saved/start/request.js";
import type { Queryable } from "../../store/queryable.js";
import type { spentHours } from "../../store/spend/hours.js";
import type { LogEntry } from "../../server/log-sink.js";

/** Whether the principal may do one kind of thing, by what `session` reads. */
export type Right = (session: Queryable, principal: string) => Promise<boolean>;

/** What the routes of saved tasks are made of. Nothing of it comes from a request. */
export interface SavedServices {
  readonly installationId: string;
  readonly ready: () => boolean;
  /** Hears of each request that the server itself is to blame for. It never throws. */
  readonly log: (entry: LogEntry) => void;
  /** The one of the process, which all that read bodies share. */
  readonly reader: BodyReader;
  readonly mayRead: Right;
  /** Whether runs are carried out, as at the start. It does not change while the server is open. */
  readonly runsState: SavedWorkspace["runs"];
  /** That of `openSealedReads`, for what has to be told of one moment. */
  readonly readView: SealedReads["readView"];
  /**
   * Whether the principal may see all of this one run. One that they may not see is told as one that never was, so
   * say no to an ID that has no run. Asked beside `mayRead`, but not for a list or a figure, which tell of every run.
   */
  readonly mayReadRun: (session: Queryable, principal: string, runId: string) => Promise<boolean>;
  readonly saving: Saving;
  readonly reviewing: Reviewing;
  readonly operating: Omit<Operating, "gates">;
  readonly rules: CheckRules;
  /** Its gates are those of every change of what is live. */
  readonly live: Pick<LiveInstallation, "state" | "gates">;
  readonly checks: Pick<SelectionChecks, "check">;
  /** The tools that a task can be granted. It asks the connections for them until `leaving` aborts. */
  readonly tools: (leaving: AbortSignal) => Promise<ToolList>;
  /** Those that one can sign in to, of the inference driver. */
  readonly providers: readonly ModelProvider[];
  /** Whether the principal may start anything. Asked before the body is read, which says what `starting` is asked of. */
  readonly mayStart: Right;
  readonly starting: Requesting;
  /** Those of `openPolls`. Whoever closes them has answered every request before. */
  readonly polls: Pick<Polls, "poll" | "stop">;
  /** Whether the principal may have runs and polls stopped that they may see. */
  readonly mayStop: Right;
  /** What reads the durable runs, or asks for one to stop, each bound to what it does that with. */
  readonly runs: {
    readonly list: (query: ClassifiedListQuery) => ReturnType<typeof listClassifiedRuns>;
    readonly stats: (query: ClassifiedStatsQuery) => ReturnType<typeof readClassifiedStats>;
    /** What was spent in the whole UTC hours between two. */
    readonly tokens: (from: number, to: number) => ReturnType<typeof spentHours>;
    readonly read: ReturnType<typeof runTreeReader>;
    /**
     * Read after the tree and within the same 30 seconds, so its reader needs a limit of time well below that. The run
     * is told without it then.
     */
    readonly selection: SavedRunReader["selection"];
    readonly source: SavedRunReader["source"];
    readonly testResult: ReturnType<typeof testResultReader>;
    readonly stop: (asking: Asking) => ReturnType<typeof askToCancel>;
  };
  /** What tells of the failures of this installation, as `keepTelling` answers it. */
  readonly notices: Pick<ReturnType<typeof keepTelling>, "blockers">;
}
