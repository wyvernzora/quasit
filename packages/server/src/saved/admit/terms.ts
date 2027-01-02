import { codes, QuasitError, type TaskLimits } from "@quasit/core";

import type { SelectedTask } from "../../durable/admission/selectors.js";
import { admittedLimits } from "../../durable/admission/sizes.js";
import { mayCallOwn } from "../../engine/tools/policy.js";
import { privateTools } from "../../engine/tools/private/state.js";
import type { AuthorityRow } from "../../store/saved/operations/authorities.js";
import { type Blocker, reachOf } from "../activate/effect/reach.js";
import type { Situation } from "../activate/effect/situation.js";
import { targetKey } from "../check/content/notes.js";
import type { SubjectTask } from "../check/subject.js";
import type { Target } from "../link/target.js";

import { type Access, accessOfRun } from "./access.js";
import { type Asked, paidModels, type PaidModels } from "./asked.js";
import type { Refusal } from "./refusal.js";

/** What tells whether two products are the same one. */
export type CheckedTask = Pick<SubjectTask, "id" | "version" | "abi" | "product">;

/** What was read of the one selection that the run is to have. */
export interface TermsRead {
  /** The tasks of the snapshot under the settings, with what the root leads to. */
  readonly situation: Situation;
  /**
   * Those of the one check that the run rests on: for a live run that of `coveringCheck`, and none where there is no
   * such check, and for a test its own.
   */
  readonly checked: readonly CheckedTask[];
  /** Those of `authorityKeys` that there are, read no earlier than the settings. */
  readonly authorities: readonly AuthorityRow[];
}

/** All that a run may use. */
export interface RunTerms extends Access {
  /**
   * The root first. A binding that is not `allowed` is one that a test did not ask to call: a run with one that the
   * settings or the policy refuse has no terms.
   */
  readonly tasks: readonly SelectedTask[];
  readonly models: PaidModels;
  readonly limits: TaskLimits;
}

export type TermsOutcome =
  | { readonly state: "allowed"; readonly terms: RunTerms }
  | { readonly state: "refused"; readonly refusals: readonly Refusal[] };

type IsAsked = (target: Target) => boolean;

/** A live run asks for all that it leads to. A test runs every task that no fixture answers for. */
function askedBy(asked: Asked): IsAsked {
  if (asked.kind === "live") {
    return () => true;
  }
  const live = new Set(asked.may.live.map(targetKey));
  return target => target.kind === "task" || live.has(targetKey(target));
}

/** A test that answers for a connection needs it to be there, but not that anybody may use it. */
function isInTheWay(asked: Asked, { code, kind, id, tool }: Blocker) {
  if (asked.kind === "live" || kind !== "connection" || code === "unknown_connection") {
    return true;
  }
  return asked.may.live.some(
    target => target.kind === "connection" && target.id === id && (tool === undefined || target.tool === tool),
  );
}

/** Whether the check that the run rests on was of this very product. Once a server prepares otherwise, it is not. */
export const wasChecked = (checked: readonly CheckedTask[], { id, version, abi, product }: CheckedTask) =>
  checked.some(task => task.id === id && task.version === version && task.abi === abi && task.product === product);

/** What the target of a whole link is called now, for people. `ownName` is that of a tool of the server's own. */
function nameOf({ tasks, connections }: Situation, target: Target, ownName: string) {
  switch (target.kind) {
    case "task":
      return tasks.get(target.id)?.name ?? "";
    case "connection":
      return `${connections.get(target.id)?.name ?? ""}/${target.tool}`;
    case "builtin":
      return ownName;
  }
}

/** One task of a closure in which nothing is broken, with what the run may not use of it. */
function selectedTask({ situation, checked }: TermsRead, taskId: string, isAsked: IsAsked) {
  const task = situation.tasks.get(taskId);
  const projection = situation.projections.get(taskId);
  if (!task?.product || projection?.state !== "whole") {
    throw new QuasitError(codes.internal, "A task that a run reaches is broken, and nothing told of it");
  }
  const { id, version, name, driver, digest, abi, product } = task;
  const bindings = projection.tools.map(({ binding, target }) => ({
    ...{ alias: binding.alias, target, name: nameOf(situation, target, binding.target) },
    allowed: isAsked(target),
  }));
  const isDenied = projection.tools.some(
    ({ binding, target }) => target.kind === "builtin" && isAsked(target) && !mayCallOwn(binding.target, binding),
  );
  const refused = [...(wasChecked(checked, task) ? [] : ["not_checked"]), ...(isDenied ? ["not_granted"] : [])];
  return {
    selected: { id, version, name, driver, authored: digest, abi, product, bindings } satisfies SelectedTask,
    refusals: refused.map((code): Refusal => ({ code, kind: "task", id })),
  };
}

/** Each tool of the server's own that a test asks for, where it would act on what live runs share. */
function sharedTools(tasks: readonly SelectedTask[]): Refusal[] {
  const asked = tasks.flatMap(({ bindings }) => bindings.filter(({ allowed }) => allowed));
  const shared = asked.filter(({ target, name }) => target.kind === "builtin" && !privateTools.has(name));
  const ids = new Set(shared.map(({ target }) => target.id));
  return [...ids].map(id => ({ code: "no_private_state", kind: "builtin", id }));
}

/** What a test asks for beyond its root, or may not ask for at all. */
function refusedOfTest(asked: Asked, tasks: readonly SelectedTask[]): Refusal[] {
  if (asked.kind === "live") {
    return [];
  }
  const { may, case: selected, root } = asked;
  const versions = new Map(tasks.map(({ id, version }) => [id, version]));
  const reached = new Set([
    ...tasks.map(({ id }) => targetKey({ kind: "task", id })),
    ...tasks.flatMap(({ bindings }) => bindings.map(({ target }) => targetKey(target))),
  ]);
  const beyond = may.live.filter(target => !reached.has(targetKey(target)));
  const unpaid = may.modelGrants.filter(({ taskId, version }) => versions.get(taskId) !== version);
  return [
    ...(selected && selected.taskId !== root ? [{ code: "other_owner", kind: "case", id: selected.id } as const] : []),
    ...beyond.map(target => ({ code: "not_reached", ...target })),
    ...unpaid.map(({ taskId: id }) => ({ code: "not_reached", kind: "task", id }) as const),
    ...sharedTools(tasks),
  ];
}

/**
 * What a run may use, or what keeps it from being admitted. What its tasks, the settings or the secrets lack is answered
 * alone: until that is there, nobody can tell all that the root leads to. It reads nothing and goes by IDs alone. Throws
 * `invalid` for limits that no durable run can have and for model grants that are not exact.
 */
export function runTerms(read: TermsRead, asked: Asked): TermsOutcome {
  const { situation, authorities } = read;
  const reach = reachOf(situation, asked.root);
  const inTheWay = reach.blockers.filter(blocker => isInTheWay(asked, blocker));
  if (inTheWay.length > 0) {
    return { state: "refused", refusals: inTheWay };
  }
  const isAsked = askedBy(asked);
  const found = reach.taskIds.map(id => selectedTask(read, id, isAsked));
  const tasks = found.map(({ selected }) => selected);
  const { refusals: ofAccess, ...access } = accessOfRun(tasks, situation.connections, authorities);
  const refusals = [...found.flatMap(one => one.refusals), ...refusedOfTest(asked, tasks), ...ofAccess];
  if (refusals.length > 0) {
    return { state: "refused", refusals };
  }
  const limits = admittedLimits(situation.settings.server.limits);
  return { state: "allowed", terms: { tasks, ...access, models: paidModels(asked, limits), limits } };
}
