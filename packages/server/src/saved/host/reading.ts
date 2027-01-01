import { readPatiently, type Reading } from "../../durable/patient-read.js";
import type { Queue } from "../../server/one-at-a-time.js";
import { isPassing } from "../../store/failure.js";
import { refusalIn } from "../read/refusal.js";

const waiting = { msg: "run waiting for its saved versions", code: "saved_versions_unavailable" };

/** Who reads what it was admitted with. */
export interface SavedReader {
  readonly id: string;
  /** The saved versions of one run can take as much memory as the largest ones may, so no two are read at once. */
  readonly reads: Queue;
  readonly reading: Reading;
  /** As for `readPatiently`. */
  readonly refuse?: () => Promise<void>;
}

/** Read it in turn, however long the database takes. Once `closing` aborts no other read begins. */
export function readSaved<T>({ id, reads, reading, refuse }: SavedReader, read: () => Promise<T>) {
  const readInTurn = () =>
    reads.run(() => {
      reading.closing.throwIfAborted();
      return read();
    });
  return readPatiently(id, { read: readInTurn, isPassing, waiting }, reading, refuse).catch((error: unknown) => {
    throw refusalIn(error) ?? error;
  });
}
