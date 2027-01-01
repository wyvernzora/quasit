import { onTestFinished } from "vitest";

import { sealedInputReader } from "../../../dist/durable/history/input.js";
import { openSealedReads } from "../../../dist/durable/history/read-pool.js";
import { SavedRunReader, type SavedRunReaderOptions } from "../../../dist/saved/read/reader.js";
import { admissionOf } from "../../../dist/store/saved/admitted/runs.js";
import type { Queryable } from "../../../dist/store/queryable.js";

import { openSelectors } from "./sealed-runs.js";

const limits = { maxConcurrent: 4, timeoutMs: 20_000 };

/** What tells what the runs were made from that an installation has queued, by sessions of its own. */
export async function savedRunReader(url: string, db: Queryable, replaced: Partial<SavedRunReaderOptions> = {}) {
  const reads = await openSealedReads({ url });
  onTestFinished(() => reads.close());
  return new SavedRunReader({
    admissionOf: runId => admissionOf(db, runId),
    sealedInput: sealedInputReader(reads, limits),
    ...{ open: openSelectors, db, limits },
    ...replaced,
  });
}
