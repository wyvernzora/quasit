import { AssertionError } from "node:assert";
import { setTimeout } from "node:timers/promises";

import { evaluateRun, type EvaluationHost, type Journal, type JsonObject } from "@quasit/core";

/** The deadline that ends a task which gets no reply. */
const timeoutMs = 3000;
/** Fails the test before the runner's own five seconds do. */
const boundMs = 4000;

const emptyJournal: Journal = {
  saved: new Map(),
  name: step => JSON.stringify(step),
  async record(_position, _name, _step, write) {
    const at = Date.now();
    return { ...(await write(at)), at };
  },
};

/** Evaluate a task against an empty journal. */
export async function evaluate(host: EvaluationHost, task: string, input: JsonObject) {
  const { result } = evaluateRun({ ...host, limits: { timeoutMs } }, { task, input }, emptyJournal);
  const late = setTimeout(boundMs, undefined, { ref: false }).then(() => {
    throw new AssertionError({ message: "The evaluation is still pending" });
  });
  return Promise.race([result, late]);
}
