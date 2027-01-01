import { createHash } from "node:crypto";

import type { Executable } from "../../changes/workflow.js";
import type { LinkedBinding } from "../../link/target.js";

import { accessFault, type AccessFault, isGranted } from "./access.js";
import type { Situation } from "./situation.js";

/** Why a workflow cannot do what it is there for. It names things by their IDs and quotes nothing. */
export interface Blocker {
  readonly code: string;
  readonly kind: "task" | "connection" | "workflow";
  readonly id: string;
  /** The tool of the connection that may not be called, where that is what is wrong. */
  readonly tool?: string;
}

/** A tool of a connection that something reached calls. */
export interface UsedTool {
  readonly connectionId: string;
  readonly tool: string;
}

/** What one task leads to under one settings. */
export interface Reach {
  /** All that it can execute, which has to be whole for anything to be started. */
  readonly closure: Executable;
  /** The tasks that it reaches and that are there, itself included. */
  readonly taskIds: readonly string[];
  readonly used: readonly UsedTool[];
  readonly blockers: readonly Blocker[];
}

/** What keeps a task from being executed. What only keeps it from using a connection is an `AccessFault` or a grant. */
type Break = "unknown_task" | "unprepared_task" | "broken_link" | "ambiguous_name" | "unknown_connection";

const breaks: ReadonlySet<string> = new Set<Break>([
  ...(["unknown_task", "unprepared_task", "broken_link", "ambiguous_name", "unknown_connection"] as const),
]);

function connectionBlockers(situation: Situation, { connectionId: id, tool }: UsedTool): Blocker[] {
  const connection = situation.connections.get(id);
  const blocked = (code: Break | AccessFault): Blocker => ({ code, kind: "connection", id });
  if (!connection) {
    return [blocked("unknown_connection")];
  }
  const fault = accessFault(connection, situation.held);
  return [
    ...(fault ? [blocked(fault)] : []),
    ...(isGranted(connection, tool) ? [] : [{ code: "no_grant", kind: "connection", id, tool } as const]),
  ];
}

/** What one reached task leads to itself. */
interface Step {
  readonly calls: readonly string[];
  readonly used: readonly UsedTool[];
  readonly blockers: readonly Blocker[];
}

function stepOf(situation: Situation, id: string): Step {
  const task = situation.tasks.get(id);
  const blocked = (code: Break): Blocker => ({ code, kind: "task", id });
  if (!task) {
    return { calls: [], used: [], blockers: [blocked("unknown_task")] };
  }
  const targets = (task.tools ?? []).map(({ link }: LinkedBinding) => link.target);
  const used = targets.flatMap(target =>
    target.kind === "connection" ? [{ connectionId: target.id, tool: target.tool }] : [],
  );
  const isUnprepared = task.product === null || !task.tools || task.contract === null;
  const own: Blocker[] = isUnprepared ? [blocked("unprepared_task")] : [];
  if (!situation.projections) {
    own.push(blocked("ambiguous_name"));
  }
  if (isUnresolved(situation, id)) {
    own.push(blocked("broken_link"));
  }
  return {
    calls: targets.flatMap(target => (target.kind === "task" ? [target.id] : [])),
    used,
    blockers: [...own, ...used.flatMap(one => connectionBlockers(situation, one))],
  };
}

/** Whether a link leads to nothing, or to a built-in tool that is gone. What else is gone is told of by itself. */
function isUnresolved({ projections }: Situation, id: string) {
  const projection = projections?.get(id);
  return (
    projection?.state === "broken" &&
    projection.broken.some(({ link: { target } }) => target.kind === "unresolved" || target.kind === "builtin")
  );
}

/** Each value once, by what it says. */
export const distinct = <Value>(values: readonly Value[]) => [
  ...new Map(values.map(value => [JSON.stringify(value), value])).values(),
];

/** The digest of everything in the closure, or nothing where a part of it cannot be executed. */
function closureDigest({ projections }: Situation, taskIds: readonly string[]) {
  const executions = [...taskIds].sort().map(id => {
    const projection = projections?.get(id);
    return projection?.state === "whole" ? [id, projection.execution] : undefined;
  });
  if (!executions.every(execution => execution !== undefined)) {
    return undefined;
  }
  return createHash("sha256")
    .update(JSON.stringify(["quasit saved closure", 1, executions]))
    .digest("hex");
}

function closureOf(situation: Situation, root: string, { taskIds, blockers }: Omit<Reach, "closure">): Executable {
  if (!situation.tasks.has(root)) {
    return { state: "missing" };
  }
  const digest = blockers.some(({ code }) => breaks.has(code)) ? undefined : closureDigest(situation, taskIds);
  return digest === undefined ? { state: "broken" } : { state: "whole", digest };
}

/** All that a task leads to. Each thing is looked at once, so a cycle ends. */
export function reachOf(situation: Situation, root: string): Reach {
  const ids = new Set([root]);
  const steps: Step[] = [];
  // A set also visits what is added to it meanwhile.
  for (const id of ids) {
    const step = stepOf(situation, id);
    step.calls.forEach(called => ids.add(called));
    steps.push(step);
  }
  const reach = {
    taskIds: [...ids].filter(id => situation.tasks.has(id)),
    used: distinct(steps.flatMap(({ used }) => used)),
    blockers: distinct(steps.flatMap(({ blockers }) => blockers)),
  };
  return { ...reach, closure: closureOf(situation, root, reach) };
}
