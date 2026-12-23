/** How many entries an array or object may hold and still start open. */
export const openLimit = 20;

/** How deep a container may lie and still start open. */
export const openDepth = 3;

/** A path into a value, as the capture policy names it: keys, with decimal strings for indices. */
export type Path = readonly string[];

/**
 * How many entries a nonempty array or object holds, undefined for anything shown in one piece. It reads no entry, so
 * a collapsed container costs nothing for what it holds.
 */
export function size(value: unknown): number | undefined {
  const count = Array.isArray(value)
    ? value.length
    : typeof value === "object" && value
      ? Object.keys(value).length
      : 0;
  return count || undefined;
}

/** A value's entries when it is a nonempty array or object, by key; undefined for anything shown in one piece. */
export function entries(value: unknown): [string, unknown][] | undefined {
  if (Array.isArray(value)) return value.length ? value.map((item, index) => [String(index), item]) : undefined;
  if (typeof value === "object" && value !== null) {
    const pairs = Object.entries(value);
    return pairs.length ? pairs : undefined;
  }
  return undefined;
}

/** A value shown in one piece, exactly as JSON writes it, so that `""`, `null`, `{}` and `[]` read as themselves. */
export const scalarText = (value: unknown) => JSON.stringify(value);

/** A container's summary while it is collapsed. */
export function summary(value: unknown, size: number) {
  const [noun, wrap] = Array.isArray(value) ? ["item", "[]"] : ["key", "{}"];
  return `${wrap[0] ?? ""} ${String(size)} ${noun}${size === 1 ? "" : "s"} ${wrap[1] ?? ""}`;
}

/** Whether a container starts open: a small one near the top does, a large or deep one starts collapsed. */
export const startsOpen = (depth: number, size: number) => depth < openDepth && size <= openLimit;

/** Whether the capture policy hid the value at `path`, which the trace then records as `null`. */
export const hiddenAt = (hidden: readonly Path[], path: Path) =>
  hidden.some(other => other.length === path.length && other.every((key, index) => key === path[index]));
