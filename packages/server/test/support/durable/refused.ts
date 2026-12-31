import { expect } from "vitest";

import { RecordRefusal } from "../../../src/durable/refusal.js";

/** What `work` throws, or undefined, so that work that is let through fails an assertion. */
export function thrownBy(work: () => unknown) {
  try {
    work();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** The refusal that `work` throws. */
export function refused(work: () => unknown) {
  const thrown = thrownBy(work);
  expect(thrown).toBeInstanceOf(RecordRefusal);
  return thrown as RecordRefusal;
}

/** The refusal that `work` rejects with. */
export async function refusal(work: Promise<unknown>) {
  const thrown: unknown = await work.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(thrown).toBeInstanceOf(RecordRefusal);
  return thrown as RecordRefusal;
}
