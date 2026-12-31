import { setImmediate as nextTurn } from "node:timers/promises";

import type { StoredMembers } from "../../store/saved/draft/members.js";
import { readContents, type SizedVersion } from "../../store/saved/draft/contents.js";
import type { Queryable } from "../../store/queryable.js";
import type { SaveCoverage } from "../check/queue.js";
import type { ObjectId } from "../identity/ids.js";

import { decodeTask } from "./authored.js";
import { affectedTasks, type DraftDifference } from "./changes.js";
import type { PreparedSave } from "./prepare.js";

/** The most content that is read to find who calls a task. */
const maxReadBytes = 32 * 1024 * 1024;

const callees = (authored: Uint8Array) =>
  decodeTask(authored).tools.flatMap(({ link }) => (link.target.kind === "task" ? [link.target.id] : []));

/** The stored task versions of a prepared draft, with their sizes. */
function storedVersions(taskSizes: StoredMembers["taskSizes"], { members, newTasks }: PreparedSave) {
  const made = new Set(newTasks.map(({ member }) => member.version));
  return members.tasks
    .filter(({ version }) => !made.has(version))
    .map(({ version }) => ({ version, bytes: taskSizes.get(version)?.bytes ?? Infinity }));
}

async function* linkedContents(db: Queryable, sizes: readonly SizedVersion[], { newTasks }: PreparedSave) {
  yield* readContents(db, "quasit_task_version", sizes);
  for (const { member, authored } of newTasks) {
    await nextTurn();
    yield { version: member.version, authored };
  }
}

/**
 * What a check of a prepared draft has to look at: the tasks that the save affects, and whatever calls one of them.
 * A task that no longer does is itself among the affected ones, since its links change only with its version. It is
 * every task where finding the callers takes too much reading.
 */
export async function saveCoverage(
  db: Queryable,
  { taskSizes }: StoredMembers,
  prepared: PreparedSave,
  changes: DraftDifference,
): Promise<SaveCoverage> {
  const sizes = storedVersions(taskSizes, prepared);
  const total = [...sizes.map(({ bytes }) => bytes), ...prepared.newTasks.map(({ authored }) => authored.byteLength)];
  if (total.reduce((sum, bytes) => sum + bytes, 0) > maxReadBytes) {
    return "all";
  }
  const ids = new Map(prepared.members.tasks.map(({ version, id }) => [version, id]));
  const changed = affectedTasks(changes);
  const affected = new Set<ObjectId>(changed);
  const callers = new Set<ObjectId | undefined>();
  for await (const { version, authored } of linkedContents(db, sizes, prepared)) {
    if (callees(authored).some(id => affected.has(id))) {
      callers.add(ids.get(version));
    }
  }
  return { changed, callers: [...callers].filter(id => id !== undefined).sort() };
}
