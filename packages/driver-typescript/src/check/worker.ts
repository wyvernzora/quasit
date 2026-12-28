import { parentPort, workerData } from "node:worker_threads";

import type { CheckedTask, CheckTask } from "./job.js";
import { declarations } from "./declarations/generate.js";
import { typeCheck } from "./program.js";

/** Generate every task's declarations, then type-check all of them in one program. Runs only in a worker. */
export async function checkJob(tasks: readonly CheckTask[]): Promise<CheckedTask[]> {
  const generated = await Promise.all(tasks.map(task => declarations(task).catch(() => undefined)));
  const typed = tasks.flatMap((task, index) => {
    const declared = generated[index];
    return declared ? [{ index, source: task.source, declarations: declared.text }] : [];
  });
  const checked = typeCheck(typed);
  return tasks.map((_, index) => {
    const declared = generated[index];
    const checkedIndex = typed.findIndex(entry => entry.index === index);
    return declared
      ? {
          declarations: declared.text,
          untyped: declared.untyped,
          problems: [],
          references: [],
          ...checked[checkedIndex],
        }
      : { untyped: [], problems: [], references: [] };
  });
}

if (parentPort) {
  parentPort.postMessage(await checkJob(workerData as readonly CheckTask[]));
}
