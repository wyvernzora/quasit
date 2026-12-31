import { fitsRecord, lowered, type PreparationLimits } from "../limits.js";
import { type PreparationOutcome, type PreparationRequest, unavailable } from "../outcome.js";

import { PreparationProcess } from "./process.js";

export interface PreparerOptions {
  readonly limits?: Partial<PreparationLimits>;
  /** The module that the process runs, which calls `servePreparations`. */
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

/**
 * Prepares saved tasks in a process of its own, one at a time, so that a source which takes long, or uses up the heap
 * or the stack, ends or holds up nothing else. Nothing waits for its turn: whoever schedules the work decides what
 * comes next. The process stays for the next version, with the loaded formats, until one is unavailable. It has then
 * ended before that is answered, save for a record that is too large, which no process is sent. All that prepare tasks
 * in a server share one.
 */
export class TaskPreparer {
  readonly #limits: PreparationLimits;
  readonly #entry: URL;
  #process: PreparationProcess | undefined;
  #active: Promise<PreparationOutcome> | undefined;
  #isClosed = false;

  constructor({ limits = {}, entry = new URL("./main.js", import.meta.url) }: PreparerOptions = {}) {
    this.#limits = lowered(limits);
    this.#entry = entry;
  }

  /** Once begun it runs to its end, whoever still waits, and `close` alone stops it. */
  async prepare(request: PreparationRequest): Promise<PreparationOutcome | { readonly state: "busy" }> {
    if (this.#isClosed) {
      return unavailable("closed");
    }
    if (this.#active) {
      return { state: "busy" };
    }
    if (!fitsRecord(request.authored.byteLength, this.#limits)) {
      return unavailable("record_too_large");
    }
    this.#active = this.#run(ownRequest(request));
    try {
      return await this.#active;
    } finally {
      this.#active = undefined;
    }
  }

  /** Stop what runs, and resolve once the process has ended. */
  async close() {
    this.#isClosed = true;
    this.#process?.fail("closed");
    await this.#active?.catch(() => undefined);
    await this.#endProcess();
  }

  async #run(request: PreparationRequest) {
    // A process can fail between two requests too.
    if (this.#process?.hasFailed) {
      await this.#endProcess();
    }
    if (this.#isClosed) {
      return unavailable("closed");
    }
    this.#process ??= new PreparationProcess(this.#entry, this.#limits);
    const outcome = await this.#process.prepare(request);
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
