import { counted } from "../draft/words.js";

const words: ReadonlyMap<string, string> = new Map([
  ["source", "code"],
  ["inputSchemaText", "input schema"],
  ["outputSchemaText", "output schema"],
  ["limitsText", "limits"],
  ["inputText", "input"],
  ["expectedOutputText", "expected output"],
]);

/** A field of a task or a case as the console calls it. */
export const fieldWord = (field: string) => words.get(field) ?? field;

interface Changed {
  /** The version that is live, or null without one, as is the one of the draft. */
  readonly before: unknown;
  readonly after: unknown;
  readonly fields: readonly string[];
}

/** What changes of a task, in words, with how many of its cases do. */
export function changeLine(task: Changed | undefined, cases: number) {
  const whole = task && (task.before === null ? ["new"] : task.after === null ? ["removed"] : []);
  const parts = [
    ...(whole ?? []),
    ...(task?.fields ?? []).map(fieldWord),
    ...(cases > 0 ? [counted(cases, "case")] : []),
  ];
  return parts.join(", ").replace(/^./, first => first.toUpperCase());
}
