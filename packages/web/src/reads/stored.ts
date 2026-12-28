import type { Overlay } from "../editor/overlay.js";
import type { TestPlan } from "../editor/test-panel.js";

/** Whether a value is a reader's shape. */
export type Accepts<T> = (value: unknown) => value is T;

/**
 * A value kept in `localStorage` as its reader takes it: the kept text parsed, when it parses to the shape the reader
 * `accepts`. Text that does not parse, or parses to another shape, is read as nothing kept, `initial`, so that what a
 * browser kept cannot stop a screen from showing.
 */
export function storedValue<T>(text: string | null, initial: T, accepts: Accepts<T>): T {
  if (text === null) {
    return initial;
  }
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

/** A time in milliseconds, as `Date.now()` gives it. */
export const isTime: Accepts<number> = (value): value is number => typeof value === "number" && Number.isFinite(value);

/** The test plan as it is kept: its input and answers as text, without the live targets, which are never kept. */
export const isKeptPlan: Accepts<Omit<TestPlan, "live">> = (value): value is Omit<TestPlan, "live"> =>
  isRecord(value) && typeof value.input === "string" && typeof value.answers === "string";

/** The changes kept in the browser: by path, each a text or `null` and the server's text or `null`. */
export const isOverlay: Accepts<Overlay> = (value): value is Overlay =>
  isRecord(value) && Object.values(value).every(entry => isRecord(entry) && isText(entry.text) && isText(entry.base));

/** A task's test as its Code tab keeps it: the input and the mocked answers by target, as text. */
export interface KeptTest {
  readonly input: string;
  readonly answers: Readonly<Record<string, string>>;
}

/** The same, read back; which targets are live is never kept, so a reload never leaves a write armed. */
export const isKeptTest: Accepts<KeptTest> = (value): value is KeptTest =>
  isRecord(value) &&
  typeof value.input === "string" &&
  isRecord(value.answers) &&
  Object.values(value.answers).every(answer => typeof answer === "string");
