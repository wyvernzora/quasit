// TypeScript's library does not have it yet.
const { rawJSON } = JSON as unknown as { rawJSON: (text: string) => unknown };

/** A value as JSON with each number as it was read, where `JSON.stringify` alone writes a negative zero as `0`. */
export const exactJson = (value: unknown, indent?: number) =>
  JSON.stringify(value, (_key, each: unknown) => (Object.is(each, -0) ? rawJSON("-0") : each), indent);
