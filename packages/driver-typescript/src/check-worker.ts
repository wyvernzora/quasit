import { parentPort, workerData } from "node:worker_threads";

import type { CheckedTask, CheckTask } from "./check-job.js";
import { declarations } from "./declarations.js";
import { typeCheck } from "./type-check.js";

/** Generate every task's declarations, then type-check all of them in one program. Runs only in a worker. */
export async function checkJob(tasks: readonly CheckTask[]): Promise<CheckedTask[]> {
  const generated = await Promise.all(tasks.map(task => declarations(task).catch(() => undefined)));
  const typed = tasks.flatMap((task, index) => {
    const found = generated[index];
    return found ? [{ index, source: task.source, declarations: found.text }] : [];
  });
  const checked = typeCheck(typed);
  return tasks.map((_, index) => {
    const found = generated[index];
    const at = typed.findIndex(entry => entry.index === index);
    return found
      ? { declarations: found.text, untyped: found.untyped, problems: [], references: [], ...checked[at] }
      : { untyped: [], problems: [], references: [] };
  });
}

if (parentPort) parentPort.postMessage(await checkJob(workerData as readonly CheckTask[]));
