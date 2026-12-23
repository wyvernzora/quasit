import type { Call } from "./trace.js";

/** A glyph for each status, shown beside its word so that no status is told by colour alone. */
export const glyphs: Readonly<Record<string, string>> = {
  succeeded: "✓",
  failed: "✗",
  cancelled: "⊘",
  running: "…",
  unfinished: "?",
  interrupted: "!",
};

export const glyph = (status: string) => glyphs[status] ?? "•";

/** Milliseconds for reading: under a second as ms, under a minute as seconds to a tenth, beyond as minutes and seconds. */
export function formatDuration(ms: number) {
  if (ms < 1000) return String(ms) + " ms";
  if (Math.round(ms / 100) < 600) return (ms / 1000).toFixed(1) + " s";
  const seconds = Math.round(ms / 1000);
  return `${String(Math.floor(seconds / 60))} min ${String(seconds % 60)} s`;
}

/** A call's duration as text, or nothing while it has none. */
export const duration = (call: Call) => (call.durationMs === undefined ? "" : formatDuration(call.durationMs));

/** A badge's text and what it says in words. */
export interface Badge {
  readonly text: string;
  readonly label: string;
}

/** The badges of a call in a test run: how it was answered, and that it was bound without its connection. */
export function badges(call: Call): Badge[] {
  const mode = call.mode ? [{ text: call.mode, label: "test mode" }] : [];
  return [...mode, ...(call.unlisted ? [{ text: "unlisted", label: "bound without its connection" }] : [])];
}

/** What a row of the tree marks about a call beyond its own record. */
export interface RowMarks {
  /** On the path from the root to where the run's failure began. */
  readonly onPath: boolean;
  /** Where the run's failure began. */
  readonly origin: boolean;
  /** A host or connection call that succeeded for real below a call that failed. */
  readonly completed: boolean;
}

/** The marks of a row as words, in the order the row shows them. */
export function markWords({ onPath, origin, completed }: RowMarks): string[] {
  const words = origin ? ["failure began here"] : onPath ? ["on the failure path"] : [];
  return completed ? [...words, "completed before the failure"] : words;
}

/** A row's accessible name: everything the row shows, as one line of words. */
export function rowLabel(call: Call, marks: RowMarks) {
  const mode = badges(call).map(badge => badge.label + " " + badge.text);
  return [call.name, call.driver, call.status, duration(call), call.error ?? "", ...mode, ...markWords(marks)]
    .filter(Boolean)
    .join(", ");
}
