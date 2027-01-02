import { isFull, maxUnfinished } from "../../durable/admission/capacity.js";
import type { Transaction } from "../../durable/admission/transaction.js";
import type { HeldAuthority } from "../../durable/frames/saved-run/body.js";
import { postgresOccupancyStore } from "../../store/occupancy/store.js";
import { lockGuard } from "../../store/saved/operations/guard.js";
import type { Queryable } from "../../store/queryable.js";
import { insertAdmission } from "../../store/saved/admitted/runs.js";
import { lockHeads } from "../../store/saved/draft/heads.js";
import { authorityRows } from "../../store/saved/operations/authorities.js";
import { databaseNow, heldSecrets } from "../../store/saved/operations/live.js";

import { holdsNow } from "./basis.js";
import type { Admitting, PreparedStart } from "./start.js";

/** Why a prepared run is not queued now. */
export type Hindrance =
  /** Something that it was prepared for is not so any more. Prepared again, it is ready or its refusal says why not. */
  | "changed"
  /** Something that it uses is being replaced. */
  | "closed"
  /** Something occupies the automation that was asked for. */
  | "busy"
  /** Too many runs of its queue are unfinished for who asks for another. */
  | "full";

export interface Admission {
  readonly state: "admitted" | Hindrance;
}

async function isGuardSame(session: Queryable, { automation }: PreparedStart) {
  if (!automation) {
    return true;
  }
  const guard = await lockGuard(session, automation.id);
  return guard !== undefined && !guard.isRetired && guard.action === automation.action;
}

async function areHeld(session: Queryable, authorities: readonly HeldAuthority[]) {
  const textOf = (one: HeldAuthority) => JSON.stringify([one.kind, one.subjectId, one.generation]);
  const rows = await authorityRows(session, authorities);
  const held = new Set(rows.filter(({ revoked }) => !revoked).map(textOf));
  return authorities.every(one => held.has(textOf(one)));
}

async function areThere(session: Queryable, secrets: readonly string[]) {
  const held = new Set(await heldSecrets(session));
  return secrets.every(name => held.has(name));
}

/** Whether all that was given of connections still is, and no secret that they need is gone. */
export const hasAccess = async (session: Queryable, given: Pick<PreparedStart, "authorities" | "secrets">) =>
  (await areHeld(session, given.authorities)) && (await areThere(session, given.secrets));

/** Locks the workspace and then the guard of the automation, unless the transaction has them. */
async function isAsPrepared(session: Queryable, admitting: Admitting, run: PreparedStart) {
  const { liveId } = await lockHeads(session);
  return (
    liveId === run.activationId &&
    (!run.test || (await holdsNow(session, admitting, run.test))) &&
    (await isGuardSame(session, run)) &&
    (await hasAccess(session, run))
  );
}

/**
 * Only whether what is live is installed by now. A gate can close right after this look, since a change closes its own
 * before it waits for the lock of the workspace. The run is then one from before that change: it is queued for what is
 * live, which was compared under the lock and stays so until the run is committed.
 */
export function areOpen({ gates }: Pick<Admitting, "gates">, run: Pick<PreparedStart, "gates">) {
  const preparation = gates.prepare(run.gates);
  preparation?.release();
  return preparation !== undefined;
}

/** What is in the way of the run but other runs, in the transaction of `session`. It writes nothing. */
export async function hindranceOf(
  session: Queryable,
  admitting: Admitting,
  run: PreparedStart,
): Promise<"changed" | "closed" | undefined> {
  if (!(await isAsPrepared(session, admitting, run))) {
    return "changed";
  }
  return areOpen(admitting, run) ? undefined : "closed";
}

/** What other runs are in the way of one that somebody asks for. Whoever else starts one knows of them. */
async function crowdedBy(session: Queryable, { kind, queued, automation }: PreparedStart, now: number) {
  if (kind === "automation" && automation) {
    const blocker = await postgresOccupancyStore(session).blocker(automation.id, { overlap: automation.overlap, now });
    if (blocker) {
      return "busy";
    }
  }
  const isAsked = kind === "task" || kind === "automation" || kind === "test";
  const most = kind === "test" ? maxUnfinished.test : maxUnfinished.live;
  return isAsked && (await isFull(session, queued, most)) ? "full" : undefined;
}

/**
 * Queue a prepared run with what it was admitted by, if what it was prepared for still is so. The transaction has to be
 * of `inTransaction`. Unless the run is admitted, nothing was written, so the caller may commit what it wrote itself.
 * What fails once something is written rejects, which has to roll all of it back.
 */
export async function admitStart(
  { db, enqueue }: Transaction,
  admitting: Admitting,
  run: PreparedStart,
): Promise<Admission> {
  const hindrance = await hindranceOf(db, admitting, run);
  if (hindrance) {
    return { state: hindrance };
  }
  const now = await databaseNow(db);
  const crowd = await crowdedBy(db, run, now);
  if (crowd) {
    return { state: crowd };
  }
  await insertAdmission(db, { ...run.admission, admittedAt: now });
  if (run.kind === "automation" && run.automation) {
    await postgresOccupancyStore(db).open(run.automation.id, { kind: "run", id: run.admission.id }, now);
  }
  await enqueue(run.queued, run.sealed);
  return { state: "admitted" };
}
