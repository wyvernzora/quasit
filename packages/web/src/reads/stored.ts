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

export const isBoolean: Accepts<boolean> = (value): value is boolean => typeof value === "boolean";

/** Times in milliseconds, as `Date.now()` gives them, each by the ID of what it is of. */
export const isTimes: Accepts<Readonly<Record<string, number>>> = (value): value is Record<string, number> =>
  isRecord(value) && Object.values(value).every(Number.isFinite);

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
