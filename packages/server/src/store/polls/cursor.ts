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
  const { rows } = await guarded(session.query(readProgress, [key.automationId, key.sourceId]));
  const [row] = rows as CursorRow[];
  if (!row) {
    return undefined;
  }
  const bound = { stream: decodeStream(key, row.stream), revision: BigInt(row.revision) };
  return row.cursor ? { ...bound, cursor: decodeCursor(row.cursor) } : bound;
}

const readAll = `SELECT workflow_id AS "automationId", source_id AS "sourceId", revision, stream,
  cursor IS NOT NULL AS "hasCursor" FROM quasit_cursor
WHERE (workflow_id, source_id) IN (SELECT * FROM unnest($1::text[], $2::text[]))`;

interface BindingRow extends SourceKey, Pick<CursorRow, "revision" | "stream"> {
  readonly hasCursor: boolean;
}

/**
 * How far each of these sources was read, by its automation. In place of a cursor there is null, and the cursor itself
 * is not read: it may be what nobody but the source is to see.
 */
export async function readBindings(db: Queryable, keys: readonly SourceKey[]): Promise<ReadonlyMap<string, Progress>> {
  const values = [keys.map(({ automationId }) => automationId), keys.map(({ sourceId }) => sourceId)];
  const { rows } = await guarded(db.query(readAll, values));
  return new Map(
    (rows as BindingRow[]).map(({ revision, stream, hasCursor, ...key }) => [
      key.automationId,
      { stream: decodeStream(key, stream), revision: BigInt(revision), ...(hasCursor && { cursor: null }) },
    ]),
  );
}

/** Bind a source without a cursor to the stream, which the activation gave the evidence of. */
export async function bindCursor(
  session: Queryable,
  { automationId, sourceId }: SourceKey,
  { stream, revision }: Progress,
  activationId: string,
) {
  const values = [automationId, sourceId, String(revision), activationId, encodeStream(stream)];
  await guarded(session.query(bindProgress, values));
}

/** The revision goes up only with a cursor, so that a choice made about the one before is refused. */
const advanceProgress = `UPDATE quasit_cursor
SET last_poll_at = $3, cursor = coalesce($4, cursor), revision = revision + ($4::bytea IS NOT NULL)::int
WHERE workflow_id = $1 AND source_id = $2`;

/** Store when a poll ended, and the cursor if it returned one. */
export async function advanceCursor(
  session: Queryable,
  { automationId, sourceId }: SourceKey,
  polledAt: number,
  cursor: Uint8Array | undefined,
) {
  await guarded(session.query(advanceProgress, [automationId, sourceId, polledAt, cursor]));
}

const rebindProgress = `UPDATE quasit_cursor SET revision = $3, activation_id = $4, stream = $5,
  cursor = CASE WHEN $6::boolean THEN cursor END
WHERE workflow_id = $1 AND source_id = $2`;

/** Bind a source to the stream with the cursor that it has or without one, as its progress says. */
export async function rebindCursor(
  session: Queryable,
  { automationId, sourceId }: SourceKey,
  { stream, revision, cursor }: Progress,
  activationId: string,
) {
  const values = [automationId, sourceId, String(revision), activationId, encodeStream(stream), cursor !== undefined];
  await guarded(session.query(rebindProgress, values));
}
