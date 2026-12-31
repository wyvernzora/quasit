import type { TaskText } from "./request.js";

/** A text of a task that its author writes, by the name that a request gives it. */
export type AuthoredField = Exclude<keyof TaskText, "driver">;

const maxText = 1_048_576;
const maxShortText = 65_536;

/** The most bytes of UTF-8 in each text of a task. A larger one can only come of a replacement or of a short field. */
export const taskTextBytes: Readonly<Record<AuthoredField, number>> = {
  description: maxShortText,
  inputSchemaText: maxText,
  outputSchemaText: maxText,
  limitsText: maxShortText,
  options: maxText,
  source: maxText,
};

/** In the order in which their faults are told. */
export const authoredFields = Object.keys(taskTextBytes) as readonly AuthoredField[];

/** The first text of a task that is larger than any that is saved. */
export const oversizedField = (task: TaskText) =>
  authoredFields.find(field => Buffer.byteLength(task[field]) > taskTextBytes[field]);
