import type { Queryable } from "../../../store/queryable.js";
import { outcomeBytes, outcomeSizes, versionSizes } from "../../../store/saved/check/records.js";
import { MissingRecords, readContents } from "../../../store/saved/draft/contents.js";
import { taskNames } from "../../../store/saved/labels/store.js";
import { type MemberRows, memberRows } from "../../../store/saved/validation/membership.js";
import { storedTask } from "../../check/stored-task.js";
import type { ObjectId } from "../../identity/ids.js";
import type { LinkedBinding } from "../../link/target.js";
import type { TaskContract } from "../../prepare/contract.js";
import { decodeProduct, preparationAbis } from "../../prepare/product.js";

type MemberRow = MemberRows["tasks"][number];

/** A task of the live snapshot, as far as an automation can reach it. */
export interface LiveTask extends MemberRow {
  /** What people are shown of it now, its set included. */
  readonly name: string;
  /** Nothing for one that nobody reaches, and null for one that cannot be read. */
  readonly tools?: readonly LinkedBinding[] | null;
  /** What it takes and gives. Nothing for one that the settings do not name, and null for one that cannot be read. */
  readonly contract?: TaskContract | null;
}

/** Every task of one snapshot by its ID. */
export type LiveTasks = ReadonlyMap<string, LiveTask>;

const calledBy = (tools: readonly LinkedBinding[] | null) =>
  (tools ?? []).flatMap(({ target }) => (target.kind === "task" ? [target.id] : []));

/** The bindings of these tasks, each of which is there. One whose bytes are not its own has none. */
async function bindingsOf(db: Queryable, tasks: readonly MemberRow[]) {
  const members = new Map(tasks.map(task => [task.version, task]));
  const sizes = await versionSizes(db, "quasit_task_version", [...members.keys()]);
  const bindings = new Map<ObjectId, readonly LinkedBinding[] | null>(tasks.map(({ id }) => [id, null]));
  for await (const { version, authored } of readContents(db, "quasit_task_version", sizes)) {
    const member = members.get(version);
    if (member) {
      bindings.set(member.id, storedTask(authored, member)?.tools ?? null);
    }
  }
  return bindings;
}

/** The bindings of all that `roots` lead to, themselves included. */
async function reachedBindings(db: Queryable, rows: ReadonlyMap<string, MemberRow>, roots: readonly string[]) {
  const found = new Map<string, readonly LinkedBinding[] | null>();
  let wanted = new Set(roots);
  while (wanted.size > 0) {
    const tasks = [...wanted].flatMap(id => rows.get(id) ?? []);
    const bindings = await bindingsOf(db, tasks);
    bindings.forEach((tools, id) => found.set(id, tools));
    wanted = new Set([...bindings.values()].flatMap(calledBy).filter(id => rows.has(id) && !found.has(id)));
  }
  return found;
}

function contractOf({ driver, abi, product }: MemberRow, bytes: Uint8Array): TaskContract | null {
  if (product === null || !Object.hasOwn(preparationAbis, driver)) {
    return null;
  }
  try {
    return decodeProduct(bytes, { driver: driver as keyof typeof preparationAbis, abi, digest: product }).contract;
  } catch {
    // What starts it is then blocked, as by one that was never prepared.
    return null;
  }
}

/** The contracts of these tasks, each of which is there. */
async function contractsOf(db: Queryable, tasks: readonly MemberRow[]) {
  const members = new Map(tasks.map(task => [task.version, task]));
  const contracts = new Map<string, TaskContract | null>(tasks.map(({ id }) => [id, null]));
  const sizes = await outcomeSizes(
    db,
    tasks.map(({ version, abi }) => ({ version, abi })),
  );
  for await (const { version, product } of outcomeBytes(db, sizes)) {
    const member = members.get(version);
    if (member && product) {
      contracts.set(member.id, contractOf(member, product));
    }
  }
  return contracts;
}

/**
 * The tasks of a snapshot, with what they lead to for those that `roots` reach. It reads versions and products, so call
 * it before a decision. Of that only the names can change, and a product can be added. A task that is gone is not
 * there, and one that is damaged is there as such, since what is not affected by it still has to be changed.
 */
export async function liveTasks(db: Queryable, snapshotId: string, roots: readonly string[]): Promise<LiveTasks> {
  const stored = await memberRows(db, snapshotId);
  if (!stored) {
    throw new MissingRecords();
  }
  const rows = new Map<string, MemberRow>(stored.tasks.map(task => [task.id, task]));
  const bindings = await reachedBindings(db, rows, roots);
  const contracts = await contractsOf(
    db,
    [...new Set(roots)].flatMap(id => rows.get(id) ?? []),
  );
  const names = await taskNames(db, [...rows.keys()]);
  const extended = stored.tasks.map((task): readonly [string, LiveTask] => {
    const tools = bindings.get(task.id);
    const contract = contracts.get(task.id);
    const read = { ...(tools !== undefined && { tools }), ...(contract !== undefined && { contract }) };
    return [task.id, { ...task, name: names.get(task.id) ?? task.id, ...read }];
  });
  return new Map(extended);
}
