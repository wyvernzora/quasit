import type { RunSelectors, SelectedCase } from "../../durable/admission/selectors.js";
import type { Queryable } from "../../store/queryable.js";
import { caseBytes } from "../../store/saved/check/records.js";
import { preparationLimits } from "../prepare/limits.js";
import { caseDigest, decodeCase, type StoredCase } from "../save/authored.js";

import { RunRefusal } from "./refusal.js";

/** The case that a run is a test of. */
export interface ProvenCase {
  readonly selected: SelectedCase;
  /** What its author wrote, from bytes that have the digest. */
  readonly written: StoredCase;
}

/**
 * The version of the saved case that the run is a test of, or null for any other run. It reads nothing else, so it also
 * tells the input of a run whose tasks cannot be read. Rejects with a `RunRefusal` if the version is not there, is of
 * another case or owner, is not what was admitted or cannot be read.
 */
export async function readCase(db: Queryable, { basis }: Pick<RunSelectors, "basis">): Promise<ProvenCase | null> {
  const selected = basis.kind === "test" ? basis.case : null;
  if (!selected) {
    return null;
  }
  const authored = await caseBytes(db, selected, preparationLimits.recordBytes);
  if (!authored || caseDigest(authored) !== selected.digest) {
    throw new RunRefusal("damaged_record");
  }
  try {
    return { selected, written: decodeCase(authored) };
  } catch {
    // Its own error is of no run, and would read as one of the database.
    throw new RunRefusal("damaged_record");
  }
}
