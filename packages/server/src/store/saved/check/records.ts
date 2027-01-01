import type { SelectedCase } from "../../../durable/admission/selectors.js";
import type { Digest, VersionId } from "../../../saved/identity/ids.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";
import { batchesOf } from "../draft/batches.js";
import type { SizedVersion } from "../draft/contents.js";

/** A version and the ABI that it was prepared for. */
export interface PreparedVersion {
  readonly version: VersionId;
  readonly abi: string;
}

/** What is stored of a prepared version, without the bytes. */
export interface OutcomeSize extends PreparedVersion {
  /** Null, with no bytes, for one that was refused. */
  readonly product: Digest | null;
  /** Of the product and the diagnostic, one of which is not there. */
  readonly bytes: number;
}

export interface OutcomeBytes extends PreparedVersion {
  readonly product: Uint8Array | null;
  readonly diagnostic: Uint8Array | null;
}

const columnsOf = (asked: readonly PreparedVersion[]) => [
  asked.map(({ version }) => version),
  asked.map(({ abi }) => abi),
];

/** How long each of these versions is. One that is gone is left out. */
export async function versionSizes(
  db: Queryable,
  table: "quasit_task_version" | "quasit_case_version",
  versions: readonly VersionId[],
): Promise<readonly SizedVersion[]> {
  const sql = `SELECT id AS version, octet_length(authored) AS bytes FROM ${table} WHERE id = ANY($1::text[])`;
  return (await guarded(db.query(sql, [versions]))).rows as SizedVersion[];
}

const readSizes = `SELECT outcome.version_id AS version, outcome.abi, outcome.product_digest AS product,
  coalesce(octet_length(outcome.product), 0) + coalesce(octet_length(outcome.diagnostic), 0) AS bytes
FROM unnest($1::text[], $2::text[]) AS asked (version, abi)
JOIN quasit_task_outcome AS outcome ON outcome.version_id = asked.version AND outcome.abi = asked.abi
JOIN quasit_task_version AS saved ON saved.id = outcome.version_id
  AND saved.authored_digest = outcome.authored_digest`;

/** What there is of each of these. One that was not prepared is left out. */
export async function outcomeSizes(db: Queryable, asked: readonly PreparedVersion[]): Promise<readonly OutcomeSize[]> {
  return (await guarded(db.query(readSizes, columnsOf(asked)))).rows as OutcomeSize[];
}

const readBytes = `SELECT outcome.version_id AS version, outcome.abi, outcome.product, outcome.diagnostic
FROM unnest($1::text[], $2::text[]) AS asked (version, abi)
JOIN quasit_task_outcome AS outcome ON outcome.version_id = asked.version AND outcome.abi = asked.abi`;

/** The products and diagnostics as they are stored, a bounded part of them at a time. Nothing here decodes one. */
export async function* outcomeBytes(db: Queryable, sizes: readonly OutcomeSize[]): AsyncGenerator<OutcomeBytes> {
  for (const batch of batchesOf(sizes, ({ bytes }) => bytes)) {
    yield* (await guarded(db.query(readBytes, columnsOf(batch)))).rows as OutcomeBytes[];
  }
}

const readCase = `SELECT authored FROM quasit_case_version
WHERE id = $1 AND case_id = $2 AND task_id = $3 AND octet_length(authored) <= $4`;

/** What is stored of this version, or nothing if it is not there, is of another case or owner, or has more bytes. */
export async function caseBytes(
  db: Queryable,
  { version, id, taskId }: Pick<SelectedCase, "version" | "id" | "taskId">,
  maxBytes: number,
): Promise<Uint8Array | undefined> {
  const { rows } = await guarded(db.query(readCase, [version, id, taskId, maxBytes]));
  return (rows as { readonly authored: Uint8Array }[])[0]?.authored;
}
