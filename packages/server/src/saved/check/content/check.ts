import type { PreparationLimits } from "../../prepare/limits.js";
import type { Named } from "../../link/members.js";
import { isConnectionName, type SetNames } from "../../link/names.js";
import type { StoredCase } from "../../save/authored.js";
import { fitsReport } from "../answer.js";
import type { CheckJob } from "../job.js";
import type { CheckFailure, CheckFinding, CheckReport, CheckResult, TaskReport } from "../result.js";
import { requiredCases, requiredTasks } from "../scope.js";

import { type BoundTask, checkAllBindings, type CheckedBindings } from "./bindings.js";
import { type CaseSetting, checkCase, type CheckedCase, schemaChecks, storedCase } from "./cases.js";
import { namedBindings, namesOf } from "./names.js";
import { bounded, type TaskNotes, targetKey } from "./notes.js";
import { revisionOf } from "./registry.js";
import { type ReadTask, readTask } from "./tasks.js";
import { checkTypes } from "./types.js";

/** Each of these with what was sent of it, or nothing if one was not sent. */
function recordsOf<Member extends { readonly id: string }, Sent extends { readonly id: string }>(
  members: readonly Member[],
  ids: readonly string[],
  sent: readonly Sent[],
) {
  const memberById = new Map(members.map(member => [member.id, member]));
  const sentById = new Map(sent.map(record => [record.id, record]));
  const found = ids.flatMap(id => {
    const member = memberById.get(id);
    const record = sentById.get(id);
    return member && record ? [{ member, record }] : [];
  });
  return found.length === ids.length ? found : undefined;
}

/** What the names have to be told apart for: of a review all that there is, else what the checked tasks lead to. */
function usedNames({ subject, builtins, connections }: CheckJob, tasks: readonly ReadTask[]) {
  const used = new Set<string>(
    tasks
      .flatMap(({ written }) => written?.tools ?? [])
      .flatMap(({ link }) => ("id" in link.target ? [link.target.id] : [])),
  );
  const isUsed = ({ id }: Named) => subject.scope.kind === "review" || used.has(id);
  const members = tasks.map(({ notes }) => notes.member);
  return { tasks: members, builtins: builtins.filter(isUsed), connections: connections.filter(isUsed) };
}

function boundTask(task: ReadTask, names: SetNames | undefined): BoundTask {
  const { notes, written } = task;
  const named = names && written ? namedBindings(names, written.tools, notes) : [];
  const isWhole = names !== undefined && named.length === written?.tools.length;
  return { notes, named, isWhole, revision: revisionOf(task, named) };
}

/** Of what has a name that was refused, nothing is registered, as core would not take it. */
function checkedBindings(job: CheckJob, tasks: readonly ReadTask[], found: CheckFinding[]) {
  const used = usedNames(job, tasks);
  const names = namesOf(used, found);
  const connections = used.connections.filter(isConnectionName);
  const registered = names ? { builtins: used.builtins, connections } : { builtins: [], connections: [] };
  return checkAllBindings(
    registered,
    tasks.map(task => boundTask(task, names)),
  );
}

/** Those of the tasks that something keeps from being used: themselves, or a task that they reach. */
function unusable(all: readonly TaskNotes[]) {
  const bad = new Set(all.filter(({ findings, isPartial }) => isPartial || findings.length > 0));
  const callers = new Map<string, TaskNotes[]>();
  for (const notes of all) {
    for (const called of notes.member.calls ?? []) {
      callers.set(called, [...(callers.get(called) ?? []), notes]);
    }
  }
  // A set also visits what is added to it meanwhile, each once, so a cycle ends.
  for (const { member } of bad) {
    callers.get(member.id)?.forEach(caller => bad.add(caller));
  }
  return new Set([...bad].map(({ member }) => member.id));
}

/** `mocked` has, by `targetKey`, the tools whose answers are given. */
function taskReports(all: readonly TaskNotes[], mocked?: ReadonlySet<string>): readonly TaskReport[] {
  const bad = unusable(all);
  return all.map(({ member, findings, isPartial, unresolved }) => ({
    taskId: member.id,
    isLocalComplete: !isPartial,
    blockedBy: (member.calls ?? []).filter(called => bad.has(called) && called !== member.id),
    unresolved: unresolved.filter(
      ({ connection, tool }) => !mocked?.has(targetKey({ kind: "connection", id: connection, tool })),
    ),
    ...bounded(findings),
  }));
}

function isThereIn({ subject, builtins, connections }: CheckJob): CaseSetting["isThere"] {
  const members = { task: subject.tasks, builtin: builtins, connection: connections };
  const ids = Object.fromEntries(
    Object.entries(members).map(([kind, list]) => [kind, new Set<string>(list.map(({ id }) => id))]),
  );
  return target => target.kind !== "unresolved" && ids[target.kind]?.has(target.id) === true;
}

type Cases = readonly { readonly caseId: string; readonly one: StoredCase }[];

function checkedCases(job: CheckJob, cases: Cases, tasks: readonly ReadTask[], { interfaces }: CheckedBindings) {
  const contracts = new Map(tasks.map(({ notes, product }) => [notes.member.id, product?.contract]));
  const setting = { interfaces, isThere: isThereIn(job), contracts, fits: schemaChecks() };
  return cases.map(({ caseId, one }) => checkCase(caseId, one, setting));
}

/** A test asks for one case, whose answers stand in for what nobody could be asked for. Those of a review do not. */
function reportOf({ subject }: CheckJob, tasks: readonly ReadTask[], cases: readonly CheckedCase[]) {
  const mocked = subject.scope.kind === "test" ? cases[0]?.mocked : undefined;
  return {
    tasks: taskReports(
      tasks.map(({ notes }) => notes),
      mocked,
    ),
    cases: cases.map(({ caseId, findings }) => ({ caseId, ...bounded(findings) })),
  };
}

/**
 * Check what a selection is made of, as far as that can be told without a run. Call it only in a process that has
 * nothing else to do: it can take long, or use up the heap. Rejects where the host fails.
 */
export async function checkSelection(job: CheckJob, limits: PreparationLimits): Promise<CheckResult> {
  const { subject } = job;
  const { attemptId } = subject;
  const failed = (reason: CheckFailure) => ({ state: "unavailable", attemptId, reason }) as const;
  const taskRecords = recordsOf(subject.tasks, requiredTasks(subject), job.tasks);
  const caseRecords = recordsOf(subject.cases, requiredCases(subject), job.cases);
  if (!taskRecords || !caseRecords) {
    return failed("damaged_record");
  }
  const cases = caseRecords.flatMap(({ member, record }) => {
    const one = storedCase(record, member);
    return one ? [{ caseId: member.id, one }] : [];
  });
  if (cases.length < caseRecords.length) {
    return failed("damaged_record");
  }
  const tasks = taskRecords.map(({ member, record }) => readTask(record, member));
  const found: CheckFinding[] = [];
  const bindings = checkedBindings(job, tasks, found);
  await checkTypes(tasks, bindings, limits);
  const checked = checkedCases(job, cases, tasks, bindings);
  const report: CheckReport = { ...reportOf(job, tasks, checked), workspace: bounded(found) };
  return fitsReport(report) ? { state: "checked", attemptId, report } : failed("report_too_large");
}
