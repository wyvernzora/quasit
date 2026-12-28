/** What the run button's note is worded from: the wait, the strip's errors, a bad input or answer, and the live calls. */
export interface NoteFacts {
  readonly waiting: string | undefined;
  readonly errors: number;
  readonly bad: boolean;
  readonly writes: readonly string[];
  readonly reads: number;
}

/** A count with its noun, plural unless it is one. */
const plural = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");

export const runLabel = (writes: readonly string[]) =>
  writes.length ? "Run test with " + plural(writes.length, "live write") : "Run test";

export const planNote = ({ waiting, errors, bad, writes, reads }: NoteFacts) =>
  waiting ??
  (errors > 0
    ? "Fix the errors first."
    : bad
      ? "Fix the input first."
      : writes.length
        ? writes.join(", ") + " will change real data."
        : reads
          ? plural(reads, "live read") + ", no live writes."
          : "No live calls outside Quasit.");

/** Whether the note warns of the writes the run would make for real. */
export const planWarns = ({ waiting, errors, bad, writes }: NoteFacts) =>
  waiting === undefined && errors === 0 && !bad && writes.length > 0;
