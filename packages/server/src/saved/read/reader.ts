import { codes, QuasitError } from "@quasit/core";

import { boundedReads, type ReadLimits } from "../../durable/history/bounded-reads.js";
import type { AdmittedRun, SealedInput } from "../../durable/history/input.js";
import type { Queryable } from "../../store/queryable.js";
import { CheckRefusal } from "../check/read/refusal.js";
import type { ObjectId } from "../identity/ids.js";

import { type AdmittedSelection, openedArgument, type OpenSelectors, requireAdmitted } from "./argument.js";
import { type ProvenRun, type ProvenTask, provenRun } from "./proof.js";
import { type RunDamage, RunRefusal } from "./refusal.js";

/** A run of saved versions as its admission recorded it, which never changes but for the last. */
export interface SavedRunAdmission extends AdmittedSelection {
  readonly id: string;
  /** Whether it was decided that the run goes, whatever is left of it. */
  readonly isDeletionPlanned: boolean;
}

export interface SavedRunReaderOptions {
  /** Reads no input. Nothing for a run that was not admitted or is gone. */
  readonly admissionOf: (id: string) => Promise<SavedRunAdmission | undefined>;
  /**
   * Whether the actor may see what the run was made from, as the server finds it now and not when the run began. It is
   * asked of a run that is not there too, and has to do the same work for it, so that neither a fault nor a slow answer
   * tells which runs there are.
   */
  readonly mayRead: (actor: string, admission: SavedRunAdmission | undefined) => Promise<boolean>;
  /** A `sealedInputReader`. It must end by a limit of its own, as each statement of `db` must. */
  readonly sealedInput: (run: AdmittedRun) => Promise<SealedInput>;
  readonly open: OpenSelectors;
  readonly db: Queryable;
  readonly limits: ReadLimits;
}

export interface AskedSource {
  readonly actor: string;
  readonly runId: string;
  readonly taskId: ObjectId;
}

export type SourceAnswer =
  | {
      readonly state: "proven";
      readonly task: ProvenTask;
      /** The case that the run is a test of. */
      readonly case: ProvenRun["case"];
    }
  /** There is no such run, the actor may not see it, or it does not reach the task. Which of these is not told. */
  | { readonly state: "refused" }
  | { readonly state: "deleted" }
  /** Too much is read at once, or a read failed or was late. It says nothing of the run. */
  | { readonly state: "unavailable" }
  /** What is there is not what was admitted. Other runs are not concerned. */
  | { readonly state: "damaged"; readonly damage: RunDamage; readonly selector?: RunRefusal["selector"] };

const unavailable = { state: "unavailable" } as const;

/** What a failure says of the run. One that is not known to be of what is stored says nothing of it. */
function answerTo(error: unknown): SourceAnswer {
  if (error instanceof RunRefusal) {
    const { damage, selector } = error;
    return { state: "damaged", damage, ...(selector !== undefined && { selector }) };
  }
  const isOfRecord = error instanceof QuasitError && error.code === codes.internal;
  return isOfRecord || error instanceof CheckRefusal ? { state: "damaged", damage: "damaged_record" } : unavailable;
}

/**
 * Reads what a run of saved versions was made from, for who may see it. Not for the body of a run, which was given its
 * argument. Every answer is of the versions that the run was admitted with, whatever they are called or hold now.
 */
export class SavedRunReader {
  readonly #options: SavedRunReaderOptions;
  readonly #bounded: ReturnType<typeof boundedReads>;

  constructor(options: SavedRunReaderOptions) {
    this.#options = options;
    this.#bounded = boundedReads(options.limits);
  }

  /** The source of one task that the run reaches, with the run's case. Never rejects. */
  async source(asked: AskedSource): Promise<SourceAnswer> {
    return (await this.#bounded(() => this.#source({ ...asked }))) ?? unavailable;
  }

  async #source({ actor, runId, taskId }: AskedSource): Promise<SourceAnswer> {
    const { admissionOf, mayRead } = this.#options;
    const admission = await admissionOf(runId);
    const isAllowed = await mayRead(actor, admission);
    if (!admission || !isAllowed) {
      return { state: "refused" };
    }
    if (!admission.selectors.tasks.some(({ id }) => id === taskId)) {
      return { state: "refused" };
    }
    if (admission.isDeletionPlanned) {
      return { state: "deleted" };
    }
    const answer = await this.#proven(admission, taskId).catch(answerTo);
    return this.#stillAllowed(actor, runId, answer);
  }

  /** The answer, unless it was decided while the run was read that it goes, or that the actor may not see it. */
  async #stillAllowed(actor: string, runId: string, answer: SourceAnswer): Promise<SourceAnswer> {
    const { admissionOf, mayRead } = this.#options;
    const admission = await admissionOf(runId);
    if (!admission || admission.isDeletionPlanned) {
      return { state: "deleted" };
    }
    return (await mayRead(actor, admission)) ? answer : { state: "refused" };
  }

  async #proven(admission: SavedRunAdmission, taskId: ObjectId): Promise<SourceAnswer> {
    const { sealedInput, open, db } = this.#options;
    const { id, digest, selectors } = admission;
    const argument = await sealedInput({ id, epoch: selectors.epoch, digest });
    if ("failure" in argument) {
      if (argument.failure === "unavailable") {
        return unavailable;
      }
      throw new RunRefusal(argument.failure);
    }
    requireAdmitted(await openedArgument(id, argument.sealed, open), admission);
    const run = await provenRun(db, selectors);
    const task = run.tasks.find(({ selected }) => selected.id === taskId);
    return task ? { state: "proven", task, case: run.case } : unavailable;
  }
}
