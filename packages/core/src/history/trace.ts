import type { Json } from "../json.js";
import type { CallMode } from "../test-run/plan.js";
import type { TokenUsage } from "../token-usage.js";

import type { ConversationMessage } from "./conversation.js";

/**
 * What started a run, as the host that started it says: a request to it, an automation's trigger, or a failure report.
 */
export const runOrigins = ["request", "trigger", "failure"] as const;

export type RunOrigin = (typeof runOrigins)[number];

/** Timestamps are milliseconds since the Unix epoch. */
export interface RunHeader {
  readonly runId: string;
  readonly task: string;
  readonly startedAt: number;
  /** The hexadecimal object name of the commit the run's tasks were read at, when its catalog snapshot names one. */
  readonly commit?: string;
  /** Present on a test run, whose calls are answered, live or refused as its request says. */
  readonly test?: true;
  /** The digest of the changes the run's tasks were read under, when its catalog snapshot names one. */
  readonly overlayDigest?: string;
  /** The automation that started the run, by its ID and by its name when the run started. */
  readonly workflow?: { readonly id: string; readonly name: string };
  /** What started the run, when the host that started it said. */
  readonly origin?: RunOrigin;
  /** The ID of the run whose failure this run reports, when the host that started it named one. */
  readonly failedRun?: string;
}

const outcomes = ["succeeded", "failed", "cancelled"] as const;

export type RunOutcome = (typeof outcomes)[number];

/** Every status a run summary can carry, so code that checks one at run time needs no list of its own. */
export const runStatuses = [...outcomes, "running", "interrupted"] as const;

export interface RunSummary extends RunHeader {
  readonly status: (typeof runStatuses)[number];
  /** When the run recorded its outcome. Absent while it runs and on an interrupted run, whose end nobody saw. */
  readonly endedAt?: number;
}

/** Absent payloads, redacted values and JSON null remain distinguishable. */
export type Payload =
  { redacted: true; value?: never } | { value: Json; redacted?: never; redactedPaths?: readonly (readonly string[])[] };

interface CallStart {
  type: "started";
  /** Present when the call waited for a slot: when it was made. `at` is when it left the queue. */
  queuedAt?: number;
  invocationId: string;
  parentId?: string;
  position: number;
  name: string;
  revision?: string;
  driver: string;
  /** The tool declared, for this run, that it only reads. Never on a task call. Nothing enforces it. */
  readOnly?: true;
  /** In a test run, how the call was answered. A task call that ran has none. */
  mode?: CallMode;
  /** In a test run, the tool was bound without its source, because the source could not list. */
  unlisted?: true;
  input?: Payload;
}

interface CallEnd {
  type: "finished";
  invocationId: string;
  status: RunOutcome;
  output?: Payload;
  error?: string;
  /** What a host tool reported with its failure, when the capture policy approves the call's whole output. */
  errorText?: string;
  usage?: TokenUsage;
}

/** Append in engine dispatch/completion order, even when timestamps coincide. */
export type RunEvent = { at: number } & (
  | CallStart
  | CallEnd
  | { type: "message"; invocationId: string; message: ConversationMessage }
  | { type: "retry"; invocationId: string; reason: string }
  | { type: "ended"; status: RunOutcome; error?: string }
);

export interface RunTrace extends RunSummary {
  readonly events: readonly RunEvent[];
  readonly incompleteTail?: boolean;
}
