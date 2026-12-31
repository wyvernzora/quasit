import type { Identity } from "../../../saved/changes/protected.js";
import type { DraftStamps } from "../../../saved/review/basis.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** What a save that replaces the whole draft touches beside its members. No identity is written so. */
const wholeDraft = JSON.stringify(["whole draft"]);

/** Two identities are never the same text, whatever characters their IDs and names have. */
const textOf = (identity: Identity) => JSON.stringify(identity);

const readStamps = `SELECT identity, draft_seq AS sequence FROM quasit_draft_change
WHERE identity = ANY($1::text[])`;

const writeStamps = `INSERT INTO quasit_draft_change (identity, draft_seq)
SELECT unnest($1::text[]), $2
ON CONFLICT (identity) DO UPDATE SET draft_seq = excluded.draft_seq`;

/** What stamps are read of, with the text of each. */
export interface StampKeys {
  readonly keyed: readonly (readonly [identity: Identity, text: string])[];
  /** Of all of them and the draft as a whole. */
  readonly texts: readonly string[];
}

export function stampKeys(identities: readonly Identity[]): StampKeys {
  const keyed = identities.map(identity => [identity, textOf(identity)] as const);
  return { keyed, texts: [wholeDraft, ...keyed.map(([, text]) => text)] };
}

/** When each of these, and the draft as a whole, was last changed. Zero is for what never was. */
export async function draftStamps(db: Queryable, { keyed, texts }: StampKeys): Promise<DraftStamps> {
  const { rows } = await guarded(db.query(readStamps, [texts]));
  const sequences = new Map(
    (rows as { identity: string; sequence: string }[]).map(row => [row.identity, BigInt(row.sequence)]),
  );
  return {
    identities: keyed.map(([identity, text]) => [identity, sequences.get(text) ?? 0n]),
    replacement: sequences.get(wholeDraft) ?? 0n,
  };
}

/** The text of each identity that a save touches, each of them once. */
export const touchedTexts = (identities: readonly Identity[], isReplacement: boolean): readonly string[] => [
  ...identities.map(textOf),
  ...(isReplacement ? [wholeDraft] : []),
];

/** Record that the save of the draft `sequence` touched these. `session` holds the lock of the workspace. */
export async function stampChanges(session: Queryable, texts: readonly string[], sequence: bigint) {
  await guarded(session.query(writeStamps, [texts, sequence]));
}
