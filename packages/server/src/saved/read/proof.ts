import { createHash } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";

import { differingSelector, type RunSelectors, type SelectedTask } from "../../durable/admission/selectors.js";
import type { Queryable } from "../../store/queryable.js";
import { readEvidence } from "../../store/saved/validation/evidence.js";
import { memberRows } from "../../store/saved/validation/membership.js";
import type { SavedSettings } from "../activate/settings/form.js";
import { selectionLimits } from "../check/read/limits.js";
import { selectedRecords } from "../check/read/selection.js";
import { storedTask } from "../check/stored-task.js";
import type { CheckSubject } from "../check/subject.js";
import type { ObjectId } from "../identity/ids.js";
import { isOfCheck, liveChecks } from "../recheck/covering.js";

import { type ProvenCase, readCase } from "./case.js";
import { recomputedSelectors, type WrittenTask } from "./recomputed.js";
import { RunRefusal } from "./refusal.js";
import { selectedSettings } from "./settings.js";

export interface ProvenTask {
  readonly selected: SelectedTask;
  /** What its author wrote, from bytes that have the digest. */
  readonly written: WrittenTask;
}

/** All that a run was admitted with, as it is stored and held to what was admitted. */
export interface ProvenRun {
  /** In the order of the selectors. */
  readonly tasks: readonly ProvenTask[];
  readonly case: ProvenCase | null;
}

export interface ProvenTasks {
  /** Those that the run was admitted by. */
  readonly settings: SavedSettings;
  /** In the order of the selectors, each with the bytes of its product, which are not decoded. */
  readonly tasks: readonly (ProvenTask & { readonly product: Uint8Array })[];
}

/**
 * The check that a live run was admitted by, which is one that runs of its activation can rest on. Nothing for a test.
 * What this server prepares tasks for is not asked, as the run has what it was admitted with.
 */
async function admittingCheck(db: Queryable, { basis, snapshot, settings, validation }: RunSelectors) {
  if (basis.kind !== "live") {
    return undefined;
  }
  const pair = { activationId: basis.activationId, snapshotId: snapshot.id, settingsId: settings.id };
  const checks = await liveChecks(db, pair);
  const check = checks.find(({ validationId }) => validationId === validation.id);
  if (!check) {
    throw new RunRefusal("selection_mismatch", checks.length === 0 ? "basis" : "validation");
  }
  return check;
}

/**
 * The evidence whose checksum is among the selectors. That it has expired says nothing against a run that it admitted,
 * so nobody asks here whether it still holds.
 */
export async function evidenceFor(db: Queryable, selectors: RunSelectors) {
  const check = await admittingCheck(db, selectors);
  const { basis, root, snapshot, validation } = selectors;
  const scope =
    basis.kind === "live"
      ? ({ kind: "review" } as const)
      : ({ kind: "test", root, ...(basis.case && { caseId: basis.case.id }) } as const);
  const evidence = await readEvidence(db, validation.id, { snapshotId: snapshot.id, scope });
  if (!evidence || (check && !isOfCheck(evidence, check))) {
    throw new RunRefusal("damaged_record");
  }
  // Before it says which versions are read.
  if (evidence.checksum !== validation.checksum) {
    throw new RunRefusal("selection_mismatch", "validation");
  }
  return evidence;
}

function requireSame(differing: keyof RunSelectors | undefined) {
  if (differing !== undefined) {
    throw new RunRefusal("selection_mismatch", differing);
  }
}

type Records = Awaited<ReturnType<typeof selectedRecords>>;

async function writtenTasks({ tasks }: Records, subject: CheckSubject) {
  const members = new Map(subject.tasks.map(task => [task.id, task]));
  const written = new Map<ObjectId, WrittenTask>();
  for (const { id, authored } of tasks) {
    const member = members.get(id);
    const task = member && storedTask(authored, member);
    if (!task) {
      throw new RunRefusal("damaged_record");
    }
    written.set(id, task);
    // Each can take a while to decode, and the server has other work.
    await nextTurn();
  }
  return written;
}

/** A product is not decoded, which only a server with its ABI can do. */
const hasDigest = (bytes: Uint8Array, digest: string) => createHash("sha256").update(bytes).digest("hex") === digest;

function provenTask(selected: SelectedTask, written: WrittenTask | undefined, product: Uint8Array | null | undefined) {
  if (!written || !product || !hasDigest(product, selected.product)) {
    throw new RunRefusal("damaged_record");
  }
  return { selected, written, product };
}

/**
 * Hold selectors to what is stored of the versions that they name, and answer the tasks. It reads the bytes of the
 * tasks that the run reaches, and of nothing else. Those of its case are for `readCase`. It follows no name of today and
 * compiles nothing. All of it is of records that never change, so it needs no lock.
 *
 * Rejects with a `RunRefusal`, or as what reads a selection to check does, and answers nothing in part.
 */
export async function provenTasks(db: Queryable, selectors: RunSelectors): Promise<ProvenTasks> {
  const settings = await selectedSettings(db, selectors.settings);
  const evidence = await evidenceFor(db, selectors);
  const members = await memberRows(db, selectors.snapshot.id);
  if (!members) {
    throw new RunRefusal("damaged_record");
  }
  const scope = { kind: "test", root: selectors.root } as const;
  const records = await selectedRecords(db, { ...evidence.subject, scope }, selectionLimits);
  const written = await writtenTasks(records, evidence.subject);
  requireSame(differingSelector(selectors, recomputedSelectors(selectors, { members, evidence, written })));
  // Nothing is reached from a root that is not there, and no task of it is then missing.
  requireSame(selectors.tasks[0]?.id === selectors.root ? undefined : "root");
  const products = new Map(records.tasks.map(({ id, product }) => [id, product]));
  return {
    settings,
    tasks: selectors.tasks.map(task => provenTask(task, written.get(task.id), products.get(task.id))),
  };
}

/** The versions of `provenTasks` with the case, without the products. */
export async function provenRun(db: Queryable, selectors: RunSelectors): Promise<ProvenRun> {
  const { tasks } = await provenTasks(db, selectors);
  return {
    tasks: tasks.map(({ selected, written }) => ({ selected, written })),
    case: await readCase(db, selectors),
  };
}
