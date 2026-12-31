import { resultIn } from "../../check/answer.js";
import type { CheckJob } from "../../check/job.js";
import type { CheckResult } from "../../check/result.js";
import { fitsRecord, lowered, type PreparationLimits } from "../limits.js";
import { outcomeIn, type PreparationOutcome, type PreparationRequest, unavailable } from "../outcome.js";

import { PreparationProcess, type ProcessJob } from "./process.js";

export interface PreparerOptions {
  readonly limits?: Partial<PreparationLimits>;
  /** The module that the process runs, which calls `serveJobs`. */
  readonly entry?: URL;
}

/** The fields of a request and no others, with bytes that its caller cannot change while a process is replaced. */
const ownRequest = ({ taskId, versionId, name, driver, ...stored }: PreparationRequest): PreparationRequest => ({
  taskId,
  versionId,
  name,
  driver,
  authoredDigest: stored.authoredDigest,
  abi: stored.abi,
  authored: new Uint8Array(stored.authored),
});

/** What the channel gives can be a part of a larger buffer. */
const ownOutcome = (outcome: PreparationOutcome | undefined) =>
  outcome?.state === "prepared" ? { ...outcome, bytes: new Uint8Array(outcome.bytes) } : outcome;

const busy = { state: "busy" } as const;

/**
 * Prepares saved tasks and checks saved selections in a process of its own, one at a time, so that a source which takes
 * long, or uses up the heap or the stack, ends or holds up nothing else. Nothing waits for its turn: whoever schedules
 * the work decides what comes next. The process stays for the next version or check, with the loaded formats, until one
 * is unavailable. It has then ended before that is answered, save for a record that is too large, which no process is
 * sent. All that prepare or check tasks in a server share one.
 */
export class TaskPreparer {
  readonly #limits: PreparationLimits;
  readonly #entry: URL;
  #process: PreparationProcess | undefined;
  #active: Promise<unknown> | undefined;
  #isClosed = false;

  constructor({ limits = {}, entry = new URL("./main.js", import.meta.url) }: PreparerOptions = {}) {
    this.#limits = lowered(limits);
    this.#entry = entry;
  }

  /** Once begun it runs to its end, whoever still waits, and `close` alone stops it. */
  async prepare(request: PreparationRequest): Promise<PreparationOutcome | typeof busy> {
    const refusal = this.#refusal();
    if (refusal) {
      return refusal;
    }
    if (!fitsRecord(request.authored.byteLength, this.#limits)) {
      return unavailable("record_too_large");
    }
    const own = ownRequest(request);
    return this.#begin<PreparationOutcome>({
      item: { kind: "prepare", request: own, limits: this.#limits },
      read: message => ownOutcome(outcomeIn(message, own)),
    });
  }

  /**
   * Check a selection, in the same process and as `prepare` does. The process gets a copy, so what is reported is held
   * to the subject that its caller has. That and the bytes must not change meanwhile.
   */
  async check(job: CheckJob): Promise<CheckResult> {
    const { subject } = job;
    const outcome =
      this.#refusal() ??
      (await this.#begin<CheckResult>({
        item: { kind: "check", job, limits: this.#limits },
        read: message => resultIn(message, subject),
      }));
    if (outcome.state === "checked") {
      return outcome;
    }
    const reason = outcome.state === "busy" ? "busy" : outcome.reason;
    return { state: "unavailable", attemptId: subject.attemptId, reason };
  }

  /** Stop what runs, and resolve once the process has ended. */
  async close() {
    this.#isClosed = true;
    this.#process?.fail("closed");
    await this.#active?.catch(() => undefined);
    await this.#endProcess();
  }

  #refusal() {
    if (this.#isClosed) {
      return unavailable("closed");
    }
    return this.#active && busy;
  }

  async #begin<Outcome extends { readonly state: string }>(job: ProcessJob<Outcome>) {
    const run = this.#run(job);
    this.#active = run;
    try {
      return await run;
    } finally {
      this.#active = undefined;
    }
  }

  async #run<Outcome extends { readonly state: string }>(job: ProcessJob<Outcome>) {
    // A process can fail between two jobs too.
    if (this.#process?.hasFailed) {
      await this.#endProcess();
    }
    if (this.#isClosed) {
      return unavailable("closed");
    }
    this.#process ??= new PreparationProcess(this.#entry, this.#limits);
    const outcome = await this.#process.run(job);
    if (outcome.state === "unavailable") {
      await this.#endProcess();
    }
    return outcome;
  }

  async #endProcess() {
    await this.#process?.end();
    this.#process = undefined;
  }
}
