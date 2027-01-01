import { ReplayError } from "@quasit/core";

import type { FrameBodies } from "../../frames/kinds.js";
import type { FrameSealing } from "../../frames/seal.js";
import { Evidence } from "../../interruption/evidence.js";
import { namedStep, openDiscovery, type OpenedStep, openStep } from "../../interruption/scan.js";
import { CallTree, rootPath } from "../../interruption/tree.js";
import { decodedOperation, type FailedOperation, type SavedOperation } from "../../journal/saved-steps.js";
import type { SafeCode } from "../../safe-failure.js";
import { type NamedStep, stepTags } from "../../step-name.js";

import type { StoredSteps } from "./stored.js";

interface Place {
  readonly position: number;
  readonly path: string;
  readonly tag: NamedStep["tag"] | "discovery";
}

/** A saved step for a person to see. It has neither the name nor the sealed text that going on with a run takes. */
export type ShownStep =
  | (Place & { readonly body: FrameBodies["discovery"] | OpenedStep["body"] })
  /** The step could not be recorded, for which the library stored this code. */
  | (Place & { readonly failure: SafeCode });

/** Why a trace is not all of a run that ended. */
export type Incompleteness =
  /** The run has not ended, whatever its steps say. */
  | "active"
  /** More steps are saved than the limits let be read. */
  | "limit"
  /** The steps are not those of one run, as far as they are shown, or its status says another end than they do. */
  | "contradiction"
  /** The run has ended, and the end of its root or of one of its calls is not saved. */
  | "missing_end";

export interface RunTrace {
  /** The library's status of the run at the moment that the steps are of. */
  readonly status: string;
  /** In the order of their numbers. One can be missing between two that were issued side by side. */
  readonly steps: readonly ShownStep[];
  /** Empty only if all that the run saved is shown, and it ended. */
  readonly incomplete: readonly Incompleteness[];
}

/** Those of a run that has ended. A status that is not known here says neither. */
export const endedStatuses: readonly string[] = ["SUCCESS", "ERROR", "CANCELLED", "MAX_RECOVERY_ATTEMPTS_EXCEEDED"];

/**
 * Opens each step for its own place. Rejects with a `RecordRefusal` if one does not open, and before the next step once
 * the signal is aborted.
 */
export async function traceOf(
  stored: StoredSteps,
  sealing: FrameSealing,
  decodedBytes: number,
  signal: AbortSignal,
): Promise<RunTrace> {
  const steps: ShownStep[] = [];
  const check = new TraceCheck();
  let left = decodedBytes;
  let { isCut } = stored;
  let isContradictory = false;
  try {
    for (const row of stored.rows) {
      signal.throwIfAborted();
      const saved = await decodedOperation(sealing.lineage, { ...row, workflow_uuid: sealing.lineage });
      left -= "sealed" in saved ? mostBytesIn(saved.sealed) : 0;
      if (left < 0) {
        isCut = true;
        break;
      }
      steps.push(await check.accept(saved, sealing));
    }
  } catch (error) {
    if (!(error instanceof ReplayError)) {
      throw error;
    }
    isContradictory = true;
  }
  const incomplete = check.incompleteness(stored.status, isCut, isContradictory);
  return { status: stored.status, steps, incomplete };
}

/** Known before the text is opened, since all but a little of a sealed text is base64. */
const mostBytesIn = (sealed: string) => Math.ceil(sealed.length * 0.75);

/** What the steps of one trace, added in their order, say of each other. */
class TraceCheck {
  readonly #evidence = new Evidence();
  readonly #tree = new CallTree(this.#evidence);
  #isBegun = false;
  #hasFailedStep = false;
  #hasSucceeded = false;

  /** Rejects with a `ReplayError` for a step that does not belong after those before it. None can be added then. */
  async accept(saved: SavedOperation | FailedOperation, sealing: FrameSealing): Promise<ShownStep> {
    const { position, name } = saved;
    if ("failure" in saved) {
      this.#hasFailedStep = true;
      const { path, tag } = position === 0 ? discovery : namedStep(position, name);
      return { position, path, tag, failure: saved.failure };
    }
    if (!this.#isBegun) {
      const body = await openDiscovery(saved, sealing);
      this.#isBegun = true;
      return { position, ...discovery, body };
    }
    const { step, body } = await openStep(saved, sealing);
    const { path, tag } = step;
    const isSuccess = "status" in body && body.status === "succeeded";
    this.#tree.add({ position, step, isRefused: "timeRefusal" in body, isSuccess });
    this.#hasSucceeded ||= isSuccess && path === rootPath && tag === stepTags.taskClose;
    return { position, path, tag, body };
  }

  incompleteness(status: string, isCut: boolean, isContradictory: boolean): Incompleteness[] {
    this.#tree.end();
    const isActive = !endedStatuses.includes(status);
    const known: Incompleteness[] = [
      ...(isActive ? (["active"] as const) : []),
      ...(isCut ? (["limit"] as const) : []),
      ...(isContradictory ? (["contradiction"] as const) : []),
    ];
    return known.length > 0 ? known : this.#endOf(status);
  }

  /** What is wrong with the end of a run that has ended and of which every step was read. */
  #endOf(status: string): Incompleteness[] {
    const hasOpenCall = this.#evidence.strongest().reason === "unanswered_call";
    if (!this.#tree.isClosed || hasOpenCall || this.#hasFailedStep) {
      return ["missing_end"];
    }
    // A run can also be stopped once its root has ended, so the other statuses go with any end.
    const isOther = (status === "SUCCESS" && !this.#hasSucceeded) || (status === "ERROR" && this.#hasSucceeded);
    return this.#tree.hasGap || isOther ? ["contradiction"] : [];
  }
}

const discovery = { path: rootPath, tag: "discovery" } as const;
