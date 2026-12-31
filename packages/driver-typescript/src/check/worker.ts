import { parentPort, workerData } from "node:worker_threads";

import type { CheckedTask, CheckTask } from "./job.js";
import { declarations } from "./declarations/generate.js";
import { type SourceTask, typeCheck } from "./program.js";
import { reachesOthers } from "./reach.js";

interface TypedTask extends SourceTask {
  /** Its place in the job. */
  readonly index: number;
}

/** The tasks that share a program. One that is isolated is alone if another could tell. */
function programsOf(typed: readonly TypedTask[]) {
  const alone = new Set(typed.filter(({ isolated, source }) => isolated && reachesOthers(source)));
  const together = typed.filter(task => !alone.has(task));
  return [...(together.length > 0 ? [together] : []), ...Array.from(alone, task => [task])];
}

/** Generate every task's declarations, then type-check all of them, in as few programs as can be. Runs only in a worker. */
export async function checkJob(tasks: readonly CheckTask[]): Promise<CheckedTask[]> {
  const generated: (Awaited<ReturnType<typeof declarations>> | undefined)[] = [];
  for (const task of tasks) {
    generated.push(await declarations(task).catch(() => undefined));
  }
  const typed = tasks.flatMap(({ source, isolated = false }, index) => {
    const declared = generated[index];
    return declared ? [{ index, source, isolated, declarations: declared.text }] : [];
  });
  const checked = new Map<number, ReturnType<typeof typeCheck>[number]>();
  for (const program of programsOf(typed)) {
    typeCheck(program).forEach((found, place) => checked.set(program[place]?.index ?? -1, found));
  }
  return tasks.map((_, index) => {
    const declared = generated[index];
    const none = { problems: [], references: [] };
    return declared
      ? { declarations: declared.text, untyped: declared.untyped, ...none, ...checked.get(index) }
      : { untyped: [], ...none };
  });
}

if (parentPort) {
  parentPort.postMessage(await checkJob(workerData as readonly CheckTask[]));
}
