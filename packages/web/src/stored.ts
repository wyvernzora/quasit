import type { Overlay } from "./overlay.js";
import type { TestPlan } from "./test-panel.js";

/** Whether a value is a reader's shape. */
export type Accepts<T> = (value: unknown) => value is T;

/**
 * A value kept in `localStorage` as its reader takes it: the kept text parsed, when it parses to the shape the reader
 * `accepts`. Text that does not parse, or parses to another shape, is read as nothing kept, `initial`, so that what a
 * browser kept cannot stop a screen from showing.
 */
export function storedValue<T>(text: string | null, initial: T, accepts: Accepts<T>): T {
  if (text === null) return initial;
  try {
    const value: unknown = JSON.parse(text);
    return accepts(value) ? value : initial;
  } catch {
    return initial;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown) => typeof value === "string" || value === null;

export const isBoolean: Accepts<boolean> = (value): value is boolean => typeof value === "boolean";

/** The test plan as it is kept: its input and answers as text, without the live targets, which are never kept. */
export const isKeptPlan: Accepts<Omit<TestPlan, "live">> = (value): value is Omit<TestPlan, "live"> =>
  isRecord(value) && typeof value.input === "string" && typeof value.answers === "string";

/** The changes kept in the browser: by path, each a text or `null` and the server's text or `null`. */
export const isOverlay: Accepts<Overlay> = (value): value is Overlay =>
  isRecord(value) && Object.values(value).every(entry => isRecord(entry) && isText(entry.text) && isText(entry.base));
