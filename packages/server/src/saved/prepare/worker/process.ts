import { type ChildProcess, fork } from "node:child_process";

import type { PreparationLimits } from "../limits.js";
import {
  outcomeIn,
  type PreparationOutcome,
  type PreparationRequest,
  unavailable,
  type UnavailableReason,
} from "../outcome.js";
import type { ProductBytes } from "../product.js";

import type { PreparationItem } from "./serve.js";

interface Waiting {
  readonly request: PreparationRequest;
  readonly resolve: (outcome: PreparationOutcome) => void;
}

/** It gets no environment, and a compiler can print what it reads, so its output goes nowhere. */
const forkProcess = (entry: URL, { memoryMb }: PreparationLimits) =>
  fork(entry, [String(process.pid)], {
    env: {},
    execArgv: [`--max-old-space-size=${String(memoryMb)}`],
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "advanced",
  });

/** Nothing if it does not start. Such a child must not be kept, since to kill it would kill this process's own group. */
function startProcess(entry: URL, limits: PreparationLimits) {
  try {
    const child = forkProcess(entry, limits);
    // One that has not started tells it later too, and an error that nobody hears ends this process.
    child.on("error", () => undefined);
    return child.pid === undefined ? undefined : child;
  } catch {
    return undefined;
  }
}

/** What the channel gives can be a part of a larger buffer. */
const withOwnBytes = <Prepared extends ProductBytes>(prepared: Prepared) => ({
  ...prepared,
  bytes: new Uint8Array(prepared.bytes),
});

/** One process that prepares one version at a time. After its first failure it prepares none, and only has to be ended. */
export class PreparationProcess {
  readonly #child: ChildProcess | undefined;
  readonly #ended = Promise.withResolvers<undefined>();
  readonly #limits: PreparationLimits;
  #waiting: Waiting | undefined;
  #failure: UnavailableReason | undefined;

  constructor(entry: URL, limits: PreparationLimits) {
    this.#limits = limits;
    this.#child = startProcess(entry, limits);
    if (this.#child) {
      this.#listen(this.#child);
    } else {
      this.fail("failed");
      this.#ended.resolve(undefined);
    }
  }

  get hasFailed() {
    return this.#failure !== undefined;
  }

  async prepare(request: PreparationRequest) {
    if (this.#failure) {
      return unavailable(this.#failure);
    }
    const { promise, resolve } = Promise.withResolvers<PreparationOutcome>();
    this.#waiting = { request, resolve };
    const timer = setTimeout(() => {
      this.fail("timeout");
    }, this.#limits.timeoutMs);
    try {
      const item: PreparationItem = { request, limits: this.#limits };
      // A process that is gone is told by its exit, which says more than the failure to reach it.
      this.#child?.send(item, () => undefined);
      return await promise;
    } finally {
      clearTimeout(timer);
      this.#waiting = undefined;
    }
  }

  /** The first reason stands. */
  fail(reason: UnavailableReason) {
    this.#failure ??= reason;
    this.#waiting?.resolve(unavailable(this.#failure));
  }

  /** Resolves once the process has ended. */
  async end() {
    this.#child?.kill("SIGKILL");
    await this.#ended.promise;
  }

  #listen(child: ChildProcess) {
    child.on("message", message => {
      this.#receive(message);
    });
    child.on("error", () => {
      this.fail("failed");
    });
    child.on("exit", (_code, signal) => {
      this.fail(signal === "SIGABRT" ? "out_of_memory" : "exited");
      this.#ended.resolve(undefined);
    });
  }

  #receive(message: unknown) {
    const outcome = this.#waiting && outcomeIn(message, this.#waiting.request);
    if (!outcome) {
      this.fail("malformed_answer");
    } else if (outcome.state === "unavailable") {
      this.fail(outcome.reason);
    } else {
      this.#waiting?.resolve(outcome.state === "prepared" ? withOwnBytes(outcome) : outcome);
    }
  }
}
