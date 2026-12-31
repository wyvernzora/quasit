import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";

import { onTestFinished } from "vitest";

import { type PreparerOptions, TaskPreparer } from "../../dist/saved/prepare/worker/preparer.js";

/** Its process ends with the test. */
export function preparer(options?: PreparerOptions) {
  const made = new TaskPreparer(options);
  onTestFinished(() => made.close());
  return made;
}

/** The processes that this one starts, with their starts and ends in order. */
export function startedProcesses() {
  const log: string[] = [];
  const children: ChildProcess[] = [];
  const listen = (message: unknown) => {
    const { process: child } = message as { process: ChildProcess };
    const name = String(children.push(child));
    log.push("start " + name);
    child.on("exit", () => log.push("end " + name));
  };
  subscribe("child_process", listen);
  onTestFinished(() => void unsubscribe("child_process", listen));
  const last = () => {
    const child = children.at(-1);
    if (!child) {
      throw new Error("No process was started");
    }
    return child;
  };
  return { log, last };
}
