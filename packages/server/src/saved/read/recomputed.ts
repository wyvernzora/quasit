import type { RunSelectors, SelectedBinding, SelectedTask } from "../../durable/admission/selectors.js";
import type { MemberRows } from "../../store/saved/validation/membership.js";
import type { CheckEvidence } from "../check/run/evidence.js";
import { reached } from "../check/scope.js";
import type { CheckSubject } from "../check/subject.js";
import type { ObjectId } from "../identity/ids.js";
import type { TaskFields } from "../save/authored.js";
import { membershipDigest } from "../save/membership.js";

import { RunRefusal } from "./refusal.js";

export type WrittenTask = TaskFields;

/** What is stored of the selection of a run. */
export interface StoredSelection {
  readonly members: MemberRows;
  readonly evidence: CheckEvidence;
  /** What their authors wrote of the tasks that the run reaches, read from bytes that have the digest of the subject. */
  readonly written: ReadonlyMap<ObjectId, WrittenTask>;
}

/** Of the rows as they are now. The name of a case is only in its content, and the evidence has it. */
function digestOfRows({ tasks, cases }: MemberRows, subject: CheckSubject) {
  const names = new Map(subject.cases.map(({ version, name }) => [version, name]));
  return membershipDigest({ tasks, cases: cases.map(one => ({ ...one, name: names.get(one.version) ?? "" })) });
}

function basisOf({ basis, root }: RunSelectors, { subject, context }: CheckEvidence): RunSelectors["basis"] {
  if (basis.kind === "live") {
    return { kind: "live", activationId: basis.activationId };
  }
  if (!context.test) {
    throw new RunRefusal("damaged_record");
  }
  const { permissions, fixtures } = context.test;
  const found = subject.cases.find(({ id, taskId }) => id === basis.case?.id && taskId === root);
  const selected = found && { id: found.id, taskId: found.taskId, version: found.version, digest: found.digest };
  return { kind: "test", permissions, fixtures, case: selected ?? null };
}

/**
 * The settings can be changed after the snapshot of a live run was checked and published, so its evidence has those of
 * the publication. Those of the run are its activation's, which `publishedCheck` holds it to.
 */
const settingsOf = ({ basis, settings }: RunSelectors, { context }: CheckEvidence) =>
  basis.kind === "live" ? { id: settings.id, digest: settings.digest } : context.settings;

/** The names of the server's own tools, which the engine goes by. A live run can have been admitted with later ones. */
const builtinsOf = ({ basis }: RunSelectors, { context }: CheckEvidence) =>
  basis.kind === "test" ? new Map(context.builtins.map(({ id, name }) => [id, name])) : undefined;

/** Only the admission knows what anything else was called then, and what a test asked to call. */
const bindingsOf = (
  { tools }: WrittenTask,
  admitted: readonly SelectedBinding[],
  builtins: ReturnType<typeof builtinsOf>,
): SelectedBinding[] =>
  tools.map(({ alias, target }, index) => {
    const { name = "", allowed = false } = admitted[index] ?? {};
    const known = target.kind === "builtin" && builtins ? (builtins.get(target.id) ?? "") : name;
    return { alias, target, name: known, allowed: !builtins || allowed };
  });

function tasksOf(selectors: RunSelectors, { evidence, written }: StoredSelection): SelectedTask[] {
  const { root, tasks } = selectors;
  const builtins = builtinsOf(selectors, evidence);
  const members = new Map(evidence.subject.tasks.map(task => [task.id, task]));
  const admitted = new Map(tasks.map(task => [task.id, task]));
  return [...reached([root], evidence.subject.tasks).found].flatMap(id => {
    const member = members.get(id);
    const task = written.get(id);
    if (!member || !task || member.product === null) {
      return [];
    }
    const { version, driver, digest, abi, product } = member;
    const { name = "", bindings: asked = [] } = admitted.get(id) ?? {};
    const bindings = bindingsOf(task, asked, builtins);
    return [{ id, version, name, driver, authored: digest, abi, product, bindings }];
  });
}

/**
 * The selectors that the stored selection has for a run of this root and case, to compare with `admitted`. What nothing
 * stored can tell is taken from there: the epoch, the origin, the activation, what a test may call, and the names.
 */
export function recomputedSelectors(admitted: RunSelectors, stored: StoredSelection): RunSelectors {
  const { members, evidence } = stored;
  const { subject, checksum } = evidence;
  return {
    form: 1,
    epoch: admitted.epoch,
    origin: admitted.origin,
    basis: basisOf(admitted, evidence),
    settings: settingsOf(admitted, evidence),
    snapshot: { id: subject.snapshotId, membershipDigest: digestOfRows(members, subject) },
    validation: { id: subject.attemptId, checksum },
    root: admitted.root,
    tasks: tasksOf(admitted, stored),
  };
}
