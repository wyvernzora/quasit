import { type LabelChange, type Labels, presentSet, shownName } from "../../../saved/labels/labels.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

const readNewest = `SELECT DISTINCT ON (kind, id) kind, id, name, set_id AS "setId" FROM quasit_label
WHERE ($1::bigint IS NULL OR code_seq < $1) AND ($2::text[] IS NULL OR kind = 'set' OR id = ANY($2::text[]))
ORDER BY kind, id, seq DESC`;

interface LabelRow {
  readonly kind: "set" | "task";
  readonly id: string;
  readonly name: string | null;
  readonly setId: string | null;
}

async function labelsOf(db: Queryable, codeSeq: bigint | null, tasks: readonly string[] | null): Promise<Labels> {
  const rows = (await guarded(db.query(readNewest, [codeSeq, tasks]))).rows as LabelRow[];
  return {
    sets: new Map(rows.filter(({ kind }) => kind === "set").map(({ id, name }) => [id, name])),
    tasks: new Map(
      rows.filter(({ kind }) => kind === "task").map(({ id, name, setId }) => [id, { name: name ?? "", setId }]),
    ),
  };
}

/** What everything is called now. */
export const readLabels = (db: Queryable) => labelsOf(db, null, null);

/** What everything was called when the code became live that the workspace counts as `codeSeq`. */
export const labelsBefore = (db: Queryable, codeSeq: bigint) => labelsOf(db, codeSeq, null);

/** What people are shown of these tasks now, by their IDs. */
export async function taskNames(db: Queryable, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const labels = await labelsOf(db, null, ids);
  return new Map(Array.from(labels.tasks, ([id, label]) => [id, shownName(labels, label)]));
}

/** Those of the tasks with a label, with the set that each is in now. */
export async function presentLabels(db: Queryable, ids: readonly string[]) {
  const labels = await labelsOf(db, null, ids);
  return new Map(
    Array.from(labels.tasks, ([id, { name, setId }]) => [id, { name, setId: presentSet(labels, setId) }] as const),
  );
}

const readSets = `SELECT id AS "setId", name FROM (
  SELECT DISTINCT ON (id) id, name FROM quasit_label WHERE kind = 'set' ORDER BY id, seq DESC
) AS newest WHERE name IS NOT NULL ORDER BY lower(name), id`;

/** The sets that there are, by their names. */
export const presentSets = async (db: Queryable) =>
  (await guarded(db.query(readSets))).rows as { readonly setId: string; readonly name: string }[];

const insertLabels = `INSERT INTO quasit_label (kind, id, name, set_id, actor, code_seq)
SELECT *, $5, $6 FROM unnest($1::text[], $2::text[], $3::text[], $4::text[])`;

/** Give these labels. `session` holds the workspace, whose count of labels goes up with them. */
export async function giveLabels(
  session: Queryable,
  labels: readonly LabelChange[],
  { actor, codeSeq }: { readonly actor: string; readonly codeSeq: bigint },
) {
  const columns = [
    labels.map(({ kind }) => kind),
    labels.map(({ id }) => id),
    labels.map(({ name }) => name),
    labels.map(label => (label.kind === "task" ? label.setId : null)),
  ];
  await guarded(session.query(insertLabels, [...columns, actor, codeSeq]));
}
