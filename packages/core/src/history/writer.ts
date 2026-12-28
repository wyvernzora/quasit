/* eslint-disable max-lines -- Within the 250 lines that lint allows once the package is held to the code standard. */

import { randomUUID } from "node:crypto";

import { codes, QuasitError } from "../errors.js";
import type { TaskSnapshot } from "../task/catalog.js";

import type { HistoryOptions } from "./options.js";
import type { RunEvent, RunHeader, RunOutcome } from "./trace.js";

type Origin = Pick<RunHeader, "origin" | "failedRun">;

/** One serial queue per run. Stop on the first gap, including synchronous store exceptions. */
export class RunWriter {
  readonly runId = randomUUID();
  readonly startedAt = Date.now();
  private tail = Promise.resolve();
  private created = false;
  private failed = false;
  private finished = false;
  private commit: string | undefined;
  private overlayDigest: string | undefined;
  private test = false;
  private workflow: { id: string; name: string } | undefined;
  private origin: Origin = {};

  get historyIncomplete() {
    return !!this.history && (!this.finished || this.failed);
  }

  #history: HistoryOptions | undefined;

  get history() {
    return this.#history;
  }

  constructor(history?: HistoryOptions) {
    this.#history = history;
  }

  /**
   * Turn recording off, or mark the run a test run, a workflow's run or by its origin in its header, as the request
   * asks. Whether the history captures conversations is read here, once for the run. A test run records every
   * conversation, whatever the history says. Call before the first write.
   */
  follow<T extends { record?: boolean; test?: unknown; workflow?: { id: string; name: string } } & Origin>(request: T) {
    if (request.record === false) {
      this.#history = undefined;
    }
    const capture = this.#history?.captureConversation;
    if (this.#history && typeof capture === "function") {
      this.#history = { ...this.#history, captureConversation: capture() };
    }
    this.test = request.test !== undefined;
    const { workflow } = request;
    if (workflow) {
      this.workflow = { id: workflow.id, name: workflow.name };
    }
    const { origin, failedRun } = request;
    this.origin = { ...(origin !== undefined && { origin }), ...(failedRun !== undefined && { failedRun }) };
    if (this.test && this.#history) {
      this.#history = { ...this.#history, captureConversation: true };
    }
    return request;
  }

  private enqueue(write: () => Promise<void>) {
    this.tail = this.tail.then(async () => {
      if (this.failed) {
        return;
      }
      try {
        await write();
      } catch {
        this.failed = true;
      }
    });
  }

  /** Record the commit and overlay of the run's snapshot in its header, also when its task then fails to resolve. */
  pin(snapshot: TaskSnapshot) {
    this.commit = snapshot.commit;
    this.overlayDigest = snapshot.overlayDigest;
    return snapshot;
  }

  create(task: string) {
    const { history, runId, startedAt, commit, test, overlayDigest, workflow } = this;
    if (!history || this.created) {
      return;
    }
    this.created = true;
    const header = {
      runId,
      task,
      startedAt,
      ...(commit !== undefined && { commit }),
      ...(test && { test: true as const }),
      ...(overlayDigest !== undefined && { overlayDigest }),
      ...(workflow && { workflow }),
      ...this.origin,
    };
    this.enqueue(() => history.store.create(header));
  }

  append(event: RunEvent) {
    const { history, runId } = this;
    if (history) {
      this.enqueue(() => history.store.append(runId, event));
    }
  }

  /** Persist the start before allowing dispatch, never retry an ambiguous write. */
  async ready() {
    await this.tail;
    if (this.failed) {
      throw new QuasitError(codes.unavailable, "History unavailable");
    }
  }

  async end(status: RunOutcome, error?: string) {
    // A request may fail before a registered task is known. Never store arbitrary lookup strings.
    this.create("<unresolved>");
    this.append({ type: "ended", at: Date.now(), status, ...(error && { error }) });
    await this.tail;
    this.finished = true;
  }
}
