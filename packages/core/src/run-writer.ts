import { randomUUID } from "node:crypto";

import { codes, QuasitError } from "./errors.js";
import type { HistoryOptions } from "./history.js";
import type { RunEvent, RunOutcome } from "./run-trace.js";

/** One serial queue per run. Stop on the first gap, including synchronous store exceptions. */
export class RunWriter {
  readonly runId = randomUUID();
  readonly startedAt = Date.now();
  private tail = Promise.resolve();
  private created = false;
  private failed = false;
  private finished = false;

  get historyIncomplete() {
    return !!this.history && (!this.finished || this.failed);
  }

  constructor(readonly history?: HistoryOptions) {}

  private enqueue(write: () => Promise<void>) {
    this.tail = this.tail.then(async () => {
      if (this.failed) return;
      try {
        await write();
      } catch {
        this.failed = true;
      }
    });
  }

  create(cell: string) {
    const { history, runId, startedAt } = this;
    if (!history || this.created) return;
    this.created = true;
    this.enqueue(() => history.store.create({ runId, cell, startedAt }));
  }

  append(event: RunEvent) {
    const { history, runId } = this;
    if (history) this.enqueue(() => history.store.append(runId, event));
  }

  /** Persist the start before allowing dispatch, never retry an ambiguous write. */
  async ready() {
    await this.tail;
    if (this.failed) throw new QuasitError(codes.unavailable, "History unavailable");
  }

  async end(status: RunOutcome, error?: string) {
    // A request may fail before a registered cell is known. Never store arbitrary lookup strings.
    this.create("<unresolved>");
    this.append({ type: "ended", at: Date.now(), status, ...(error && { error }) });
    await this.tail;
    this.finished = true;
  }
}
