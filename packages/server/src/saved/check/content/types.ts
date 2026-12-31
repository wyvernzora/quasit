import { type CheckedTask, checkTasks, type CheckTask, withoutExcerpts } from "@quasit/driver-typescript";

import type { PreparationLimits } from "../../prepare/limits.js";

import type { CheckedBindings } from "./bindings.js";
import type { TaskNotes } from "./notes.js";
import type { ReadTask } from "./tasks.js";

interface TypedTask {
  readonly notes: TaskNotes;
  readonly task: CheckTask;
}

/** A TypeScript task whose tools all have a type. One that lacks one is not looked at, since any stand-in would pass. */
function typedTask({ notes, written, product }: ReadTask, { types }: CheckedBindings): TypedTask | undefined {
  const tools = types.get(notes);
  if (!written || !product || !tools || written.driver !== "typescript") {
    return undefined;
  }
  const { input, output } = product.contract;
  return { notes, task: { source: written.source, input, output, tools, isolated: true } };
}

function noteTypes({ notes }: TypedTask, checked: CheckedTask | undefined) {
  const { findings } = notes;
  if (!checked) {
    notes.isPartial = true;
    return;
  }
  if (checked.declarations === undefined) {
    findings.push({ code: "untyped", message: "The schemas of this task cannot be turned into types" });
  }
  for (const alias of checked.untyped) {
    const message = "The schemas of this tool cannot be turned into types";
    findings.push({ code: "untyped_tool", message, field: "tools", alias });
  }
  for (const { file, line, column, code, message: said } of checked.problems) {
    // First without excerpts, since a name that is quoted can have a line break itself.
    const message = withoutExcerpts(said).split("\n", 1)[0] ?? "";
    // The author never sees the types that were made of the schemas, so a position in them says nothing.
    findings.push(
      file === "task.ts" ? { code, message, field: "source", line, column } : { code, message, field: "tools" },
    );
  }
}

/** Compile each task against the present interfaces of what it calls. All in one thread, which ends with its caches. */
export async function checkTypes(
  tasks: readonly ReadTask[],
  bindings: CheckedBindings,
  { timeoutMs, memoryMb }: Pick<PreparationLimits, "timeoutMs" | "memoryMb">,
) {
  const typed = tasks.map(task => typedTask(task, bindings)).filter(task => task !== undefined);
  if (typed.length === 0) {
    return;
  }
  const jobs = typed.map(({ task }) => task);
  const checked = await checkTasks(jobs, new AbortController().signal, { timeoutMs, memoryMb });
  typed.forEach((task, index) => {
    noteTypes(task, checked[index]);
  });
}
