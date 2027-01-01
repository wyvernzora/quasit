import type { Progress } from "../../triggers/progress/stream.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { decodeCursor, decodeStream, encodeStream, type SourceKey } from "./encoded.js";

const readProgress = `SELECT revision, stream, cursor FROM quasit_cursor WHERE workflow_id = $1 AND source_id = $2`;

/** A row that is bound anew has no cursor, which a change of the stream could have made mean something else. */
const bindProgress = `INSERT INTO quasit_cursor AS saved (workflow_id, source_id, revision, activation_id, stream)
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (workflow_id, source_id) DO UPDATE
SET revision = excluded.revision, activation_id = excluded.activation_id, stream = excluded.stream
WHERE saved.cursor IS NULL`;

interface CursorRow {
  readonly revision: string;
  readonly stream: Buffer;
  readonly cursor: Buffer | null;
}

/** How far the source was read, or nothing if no poll of it was ever reserved. */
export async function readCursor(session: Queryable, key: SourceKey): Promise<Progress | undefined> {
  const { rows } = await guarded(session.query(readProgress, [key.workflowId, key.sourceId]));
  const [row] = rows as CursorRow[];
  if (!row) {
    return undefined;
  }
  const bound = { stream: decodeStream(key, row.stream), revision: BigInt(row.revision) };
  return row.cursor ? { ...bound, cursor: decodeCursor(row.cursor) } : bound;
}

/** Bind a source without a cursor to the stream, which the activation gave the evidence of. */
export async function bindCursor(
  session: Queryable,
  { workflowId, sourceId }: SourceKey,
  { stream, revision }: Progress,
  activationId: string,
) {
  const values = [workflowId, sourceId, String(revision), activationId, encodeStream(stream)];
  await guarded(session.query(bindProgress, values));
}
