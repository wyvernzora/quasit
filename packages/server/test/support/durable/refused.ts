import { expect } from "vitest";

import { RecordRefusal } from "../../../src/durable/refusal.js";

/** The refusal that `work` throws. */
export function refused(work: () => unknown) {
  let thrown: unknown;
  try {
    work();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(RecordRefusal);
  return thrown as RecordRefusal;
}
