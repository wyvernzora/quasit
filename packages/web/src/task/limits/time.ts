const units = [
  ["h", 3_600_000],
  ["m", 60_000],
  ["s", 1000],
  ["ms", 1],
] as const;

/** A number of milliseconds in the largest unit that divides it evenly, such as `30s`; none at all is `0s`. */
export function timeText(ms: number) {
  const [unit, size] = units.find(([, each]) => ms > 0 && ms % each === 0) ?? ["s", 1000];
  return String(ms / size) + unit;
}

/** The milliseconds of a whole number with its unit, such as `30s` or ` 2 m `, or none when `text` is no such time. */
export function readTime(text: string) {
  const [, count, unit] = /^\s*(\d+)\s*(ms|s|m|h)\s*$/.exec(text) ?? [];
  const size = units.find(([name]) => name === unit)?.[1];
  const ms = Number(count) * (size ?? NaN);
  return Number.isSafeInteger(ms) ? ms : undefined;
}
