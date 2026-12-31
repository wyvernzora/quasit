import { type ChildProcess, fork } from "node:child_process";

import type { PreparationLimits } from "../limits.js";
import { unavailable, type UnavailableReason } from "../outcome.js";

import type { ProcessItem } from "./serve.js";

type Unavailable = ReturnType<typeof unavailable>;

/** One thing for the process to do. */
export interface ProcessJob<Outcome> {
  readonly item: ProcessItem;
  /** The outcome in what the process sent, or nothing if it is no answer to this very job. */
  readonly read: (message: unknown) => Outcome | undefined;
}

interface Waiting {
  /** Answers whether the message was an answer. */
  readonly receive: (message: unknown) => boolean;
  readonly fail: (outcome: Unavailable) => void;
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

/** One process that does one job at a time. After its first failure it does none, and only has to be ended. */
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

  async run<Outcome>({ item, read }: ProcessJob<Outcome>): Promise<Outcome | Unavailable> {
    if (this.#failure) {
      return unavailable(this.#failure);
    }
    const { promise, resolve } = Promise.withResolvers<Outcome | Unavailable>();
    const receive = (message: unknown) => {
      const outcome = read(message);
      if (outcome !== undefined) {
        resolve(outcome);
      }
      return outcome !== undefined;
    };
    this.#waiting = { receive, fail: resolve };
    const timer = setTimeout(() => {
      this.fail("timeout");
    }, this.#limits.timeoutMs);
    try {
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
    this.#waiting?.fail(unavailable(this.#failure));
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
    if (!this.#waiting?.receive(message)) {
      this.fail("malformed_answer");
    }
  }
}
