import type { RunSelectors, SelectedBinding, SelectedTask } from "../../durable/admission/selectors.js";
import type { MemberRows } from "../../store/saved/validation/membership.js";
import type { CheckEvidence } from "../check/run/evidence.js";
import { reached } from "../check/scope.js";
import type { CheckSubject } from "../check/subject.js";
import type { ObjectId } from "../identity/ids.js";
import type { LinkedBinding, Target } from "../link/target.js";
import type { TaskFields } from "../save/authored.js";
import { membershipDigest } from "../save/membership.js";

import { RunRefusal } from "./refusal.js";

export type WrittenTask = TaskFields<LinkedBinding>;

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

/** What the things in a selection are called, by their IDs. A live run has no names of the things outside its snapshot. */
interface Names {
  readonly isLive: boolean;
  readonly byId: ReadonlyMap<ObjectId, string>;
}

function namesOf({ basis }: RunSelectors, { subject, context }: CheckEvidence): Names {
  const named = [...context.connections, ...context.builtins, ...subject.tasks];
  return { isLive: basis.kind === "live", byId: new Map(named.map(({ id, name }) => [id, name])) };
}

/**
 * A test is admitted while its evidence still holds, so all that it binds has the name that the evidence has. A
 * connection or a built-in tool of a live run can have been renamed between the check and the admission, so there the
 * name is taken as admitted, with the tool that the link leads to.
 */
function nameOf(target: Target, { isLive, byId }: Names, admitted = "") {
  const toolName = target.kind === "connection" ? `/${target.tool}` : "";
  const canBeRenamed = isLive && target.kind !== "task";
  const name = canBeRenamed ? admitted.slice(0, admitted.length - toolName.length) : byId.get(target.id);
  if (!name) {
    throw new RunRefusal("selection_mismatch", "tasks");
  }
  return name + toolName;
}

/** Leaves out a binding that leads nowhere, with which no run is admitted. */
const bindingsOf = ({ tools }: WrittenTask, names: Names, admitted: readonly SelectedBinding[]): SelectedBinding[] =>
  tools.flatMap(({ alias, link: { target } }, index) => {
    if (target.kind === "unresolved") {
      return [];
    }
    const name = nameOf(target, names, admitted[index]?.name);
    // Only the admission knows what a test asked to call. A live run is admitted with nothing that it may not.
    return [{ alias, target, name, allowed: names.isLive || (admitted[index]?.allowed ?? false) }];
  });

function tasksOf(selectors: RunSelectors, { evidence, written }: StoredSelection): SelectedTask[] {
  const { root, tasks: admitted } = selectors;
  const { tasks } = evidence.subject;
  const members = new Map(tasks.map(task => [task.id, task]));
  const names = namesOf(selectors, evidence);
  const admittedBindings = new Map(admitted.map(({ id, bindings }) => [id, bindings]));
  return [...reached([root], tasks).found].flatMap(id => {
    const member = members.get(id);
    const task = written.get(id);
    if (!member || !task || member.product === null) {
      return [];
    }
    const { version, name, driver, digest, abi, product } = member;
    const bindings = bindingsOf(task, names, admittedBindings.get(id) ?? []);
    return [{ id, version, name, driver, authored: digest, abi, product, bindings }];
  });
}

/**
 * The selectors that the stored selection has for a run of this root and case, to compare with `admitted`. What nothing
 * stored can tell is taken from there: the epoch, the origin, the activation, what a test may call, and some names.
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
