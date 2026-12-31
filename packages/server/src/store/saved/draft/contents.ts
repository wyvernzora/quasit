import { codes, QuasitError } from "@quasit/core";

import type { VersionId } from "../../../saved/identity/ids.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import { batchesOf } from "./batches.js";

/** What a head selected is not all there. It is damage, unless the head selects something else by now. */
export class MissingRecords extends QuasitError {
  override name = "MissingRecords";

  constructor() {
    super(codes.internal, "A saved set cannot be read whole");
  }
}

/** A stored version, with the size of its bytes. */
export interface SizedVersion {
  readonly version: VersionId;
  readonly bytes: number;
}

export interface StoredVersion {
  readonly version: VersionId;
  readonly authored: Uint8Array;
}

/** The bytes of versions, a bounded part of them at a time. Rejects with `MissingRecords` if one is not there. */
export async function* readContents(
  db: Queryable,
  table: "quasit_task_version" | "quasit_case_version",
  versions: readonly SizedVersion[],
): AsyncGenerator<StoredVersion> {
  for (const batch of batchesOf(versions, ({ bytes }) => bytes)) {
    const ids = batch.map(({ version }) => version);
    const { rows } = await guarded(
      db.query(`SELECT id AS version, authored FROM ${table} WHERE id = ANY($1::text[])`, [ids]),
    );
    if (rows.length < batch.length) {
      throw new MissingRecords();
    }
    yield* rows as StoredVersion[];
  }
}
