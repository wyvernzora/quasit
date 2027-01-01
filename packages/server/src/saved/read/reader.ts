import { codes, QuasitError } from "@quasit/core";

import type { RunSelectors } from "../../durable/admission/selectors.js";
import { boundedReads, type ReadLimits } from "../../durable/history/bounded-reads.js";
import type { AdmittedRun, SealedInput } from "../../durable/history/input.js";
import type { MayRead } from "../../durable/history/inspect/read.js";
import type { Queryable } from "../../store/queryable.js";
import type { ObjectId } from "../identity/ids.js";

import { type AdmittedSelection, openedArgument, type OpenSelectors, requireAdmitted } from "./argument.js";
import { type ProvenRun, type ProvenTask, provenRun } from "./proof.js";
import { refusalIn, type RunDamage, RunRefusal } from "./refusal.js";

/** A run of saved versions as its admission recorded it, which never changes but for the last. */
export interface SavedRunAdmission extends AdmittedSelection {
  readonly id: string;
  /** The workflow whose action the run is, if it is one's. */
  readonly workflowId: string | null;
  /** Whether it was decided that the run goes, whatever is left of it. */
  readonly isDeletionPlanned: boolean;
}

export interface SavedRunReaderOptions {
  /** Reads no input. Nothing for a run that was not admitted or is gone. */
  readonly admissionOf: (id: string) => Promise<SavedRunAdmission | undefined>;
  /** A `sealedInputReader`. It must end by a limit of its own, as each statement of `db` must. */
  readonly sealedInput: (run: AdmittedRun) => Promise<SealedInput>;
  readonly open: OpenSelectors;
  readonly db: Queryable;
  readonly limits: ReadLimits;
}

/** What is asked of every read of a run. */
export interface AskedSelection {
  readonly runId: string;
  /**
   * Whether the caller may see what the run of this ID was made from, as the server finds it now and not when the run
   * began. It is asked before anything of the run is read, also of one that is not there, and has to do the same work
   * for both. So neither a fault nor a slow answer tells which runs there are.
   */
  readonly mayRead: MayRead;
}

export interface AskedSource extends AskedSelection {
  readonly taskId: ObjectId;
}

/** Why nothing is told of what a run was made from. */
export type Unproven =
  /** There is no such run, the caller may not see it, or it does not reach the task. Which of these is not told. */
  | { readonly state: "refused" }
  | { readonly state: "deleted" }
  /** Too much is read at once, or a read failed or was late. It says nothing of the run. */
  | { readonly state: "unavailable" }
  /** What is there is not what was admitted. Other runs are not concerned. */
  | { readonly state: "damaged"; readonly damage: RunDamage; readonly selector?: RunRefusal["selector"] };

export type SelectionAnswer = { readonly state: "proven"; readonly selectors: RunSelectors } | Unproven;

export type SourceAnswer =
  | {
      readonly state: "proven";
      readonly task: ProvenTask;
      /** The case that the run is a test of. */
      readonly case: ProvenRun["case"];
    }
  | Unproven;

const refused = { state: "refused" } as const;
const unavailable = { state: "unavailable" } as const;

/** What a failure says of the run. One that is not known to be of what is stored says nothing of it. */
function answerTo(error: unknown): Unproven {
  const refusal = refusalIn(error);
  if (!refusal) {
    return unavailable;
  }
  const { damage, selector } = refusal;
  return { state: "damaged", damage, ...(selector !== undefined && { selector }) };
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

  /**
   * What the run was admitted with, by its sealed argument and its admission alone. No saved version is read, so it is
   * told also of a run whose versions are damaged. Never rejects.
   */
  async selection(asked: AskedSelection): Promise<SelectionAnswer> {
    const selected = async (admission: SavedRunAdmission) => {
      await this.#requireArgument(admission);
      return { state: "proven", selectors: admission.selectors } as const;
    };
    return (await this.#bounded(() => this.#answered({ ...asked }, selected))) ?? unavailable;
  }

  /** The source of one task that the run reaches, with the run's case. Never rejects. */
  async source({ taskId, ...asked }: AskedSource): Promise<SourceAnswer> {
    const source = (admission: SavedRunAdmission) => this.#source(admission, taskId);
    return (await this.#bounded(() => this.#answered(asked, source))) ?? unavailable;
  }

  /**
   * What `prove` answers of the admission, if the caller may see the run before that and after. Of a run that goes
   * meanwhile the second is not asked.
   */
  async #answered<Proven>(
    { runId, mayRead }: AskedSelection,
    prove: (admission: SavedRunAdmission) => Promise<Proven | Unproven>,
  ): Promise<Proven | Unproven> {
    const { admissionOf } = this.#options;
    const admission = (await mayRead(runId)) ? await admissionOf(runId) : undefined;
    if (!admission) {
      return refused;
    }
    if (admission.isDeletionPlanned) {
      return { state: "deleted" };
    }
    const answer = await prove(admission).catch(answerTo);
    const isKept = (await admissionOf(runId))?.isDeletionPlanned === false;
    if (!isKept) {
      return { state: "deleted" };
    }
    return (await mayRead(runId)) ? answer : refused;
  }

  async #source(admission: SavedRunAdmission, taskId: ObjectId): Promise<SourceAnswer> {
    const { selectors } = admission;
    if (!selectors.tasks.some(({ id }) => id === taskId)) {
      return refused;
    }
    await this.#requireArgument(admission);
    const run = await provenRun(this.#options.db, selectors);
    const task = run.tasks.find(({ selected }) => selected.id === taskId);
    return task ? { state: "proven", task, case: run.case } : unavailable;
  }

  /** Rejects unless the sealed argument of the run is the one that was admitted, and selects the same. */
  async #requireArgument(admission: SavedRunAdmission) {
    const { sealedInput, open } = this.#options;
    const { id, digest, selectors } = admission;
    const argument = await sealedInput({ id, epoch: selectors.epoch, digest });
    if ("failure" in argument) {
      const { failure } = argument;
      // Such an error says nothing of the run, as `answerTo` takes it.
      throw failure === "unavailable"
        ? new QuasitError(codes.unavailable, "The argument of a run was not read")
        : new RunRefusal(failure);
    }
    requireAdmitted(await openedArgument(id, argument.sealed, open), admission);
  }
}
