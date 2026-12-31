import type { ConnectionAnswer, ContractSource } from "../../../src/saved/check/read/contracts.js";
import { SavedChecker, type CheckerOptions } from "../../../src/saved/check/checker.js";
import { type CheckContext, contextIdOf } from "../../../src/saved/check/context.js";
import { CheckGrant, type MayCheck } from "../../../src/saved/check/grant.js";
import type { ExplicitScope, SaveScope } from "../../../src/saved/check/queue.js";
import { storedCalls } from "../../../src/saved/check/read/selection.js";
import { type CheckSubject, type SubjectTask, subjectOf } from "../../../src/saved/check/subject.js";
import { preparationAbis } from "../../../src/saved/prepare/product.js";
import { decodeCaseHead } from "../../../src/saved/save/authored.js";
import type { SavedCase } from "../../../src/saved/save/membership.js";
import type { Queryable } from "../../../src/store/queryable.js";

export const plainContext: CheckContext = {
  settings: { id: "settings", digest: "0" },
  generations: { policy: "p1", permissions: "r1", credentials: "c1", builtins: "b1" },
  builtins: [],
  connections: [],
};

/** A host whose connections cannot be asked, but for these answers. */
export const answering = (answers: Readonly<Record<string, ConnectionAnswer>> = {}): ContractSource => ({
  builtins: () => Promise.resolve({ generation: "b1", tools: [] }),
  connection: ({ id }) => Promise.resolve(answers[id] ?? { state: "unknown" }),
});

const readTasks = `SELECT member.task_id AS id, member.name, member.version_id AS version, saved.driver,
  saved.authored_digest AS digest, outcome.product_digest AS product
FROM quasit_snapshot_task AS member JOIN quasit_task_version AS saved ON saved.id = member.version_id
LEFT JOIN quasit_task_outcome AS outcome ON outcome.version_id = saved.id
WHERE member.snapshot_id = $1 ORDER BY member.name`;

const readCases = `SELECT member.case_id AS id, member.task_id AS "taskId", member.version_id AS version, saved.digest,
  saved.authored
FROM quasit_snapshot_case AS member JOIN quasit_case_version AS saved ON saved.id = member.version_id
WHERE member.snapshot_id = $1 ORDER BY member.case_id`;

interface Asked {
  readonly snapshotId: string;
  readonly scope?: SaveScope | ExplicitScope;
  readonly context?: CheckContext;
}

/** What a check of a stored snapshot is of, from its rows, without what its tasks call. */
async function storedSelection(db: Queryable, asked: Asked): Promise<CheckSubject> {
  const { snapshotId, scope = { kind: "review" }, context = plainContext } = asked;
  const { rows: snapshots } = await db.query("SELECT membership_digest AS digest FROM quasit_snapshot WHERE id = $1", [
    snapshotId,
  ]);
  const stored = (await db.query(readTasks, [snapshotId])).rows as Omit<SubjectTask, "abi" | "calls">[];
  const cases = (await db.query(readCases, [snapshotId])).rows as (SavedCase & { readonly authored: Uint8Array })[];
  return subjectOf({
    attemptId: "attempt",
    snapshotId,
    contextId: contextIdOf(context),
    scope,
    membershipDigest: (snapshots as { digest: CheckSubject["membershipDigest"] }[])[0]?.digest ?? ("" as never),
    tasks: stored.map(task => ({
      ...task,
      abi: preparationAbis[task.driver as keyof typeof preparationAbis],
      calls: null,
    })),
    cases: cases.map(({ authored, ...one }) => ({ ...one, name: decodeCaseHead(authored).name })),
  });
}

/** A grant for whoever may, who alone causes a read of what the tasks call. */
async function storedGrant(db: Queryable, asked: Asked, mayCheck: MayCheck = () => Promise.resolve(true)) {
  const grant = await CheckGrant.forActor(await storedSelection(db, asked), "someone", mayCheck);
  if (!grant) {
    throw new Error("Not granted");
  }
  return grant.withCalls(await storedCalls(db, grant));
}

export const storedSubject = async (db: Queryable, asked: Asked) => (await storedGrant(db, asked)).subject;

/** Check a stored snapshot for someone who may, from the rows as they are now. */
export async function checkStored(options: CheckerOptions, asked: Asked, mayCheck?: MayCheck) {
  const grant = await storedGrant(options.reads, asked, mayCheck);
  return new SavedChecker(options).check(grant, asked.context ?? plainContext);
}
