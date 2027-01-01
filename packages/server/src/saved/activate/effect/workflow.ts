import { createHash } from "node:crypto";

import type { TaskRevision, Trigger } from "@quasit/core";

import { encodeJson } from "../../../durable/encode-json.js";
import { scheduleOf } from "../../../triggers/schedule-settings.js";
import { triggerSource } from "../../../triggers/source.js";
import type { EffectiveWorkflow } from "../../changes/workflow.js";
import type { SavedProducer, SavedWorkflow } from "../settings/form.js";

import { accessOf, isGranted } from "./access.js";
import { brokenRule, inputFault, problem } from "./input.js";
import { type Blocker, distinct, type Reach, reachOf, type UsedTool } from "./reach.js";
import type { Situation } from "./situation.js";

/** A blocker with what the settings say that it is a fault of. Once they say another thing there, it is another fault. */
export interface Fault {
  readonly of: unknown;
  readonly blocker: Blocker;
}

/** What something that the settings start comes to. */
export interface Started {
  /** What is found to be wrong without asking any server. */
  readonly faults: readonly Fault[];
  readonly taskIds: readonly string[];
  /** Equal where the same is executed and used. */
  readonly reach: unknown;
  /** What the settings hand to what is executed, as text, since a task can tell the order of keys. */
  readonly given: string;
}

/** One workflow under one settings: what it does, what it reaches, and why it cannot. */
export interface WorkflowState extends Started {
  readonly effective: EffectiveWorkflow;
}

/** The digest of every access that the used tools have, or lack, and of the name that each connection is called by. */
export function authorityOf({ connections, held }: Situation, used: readonly UsedTool[]) {
  const byConnection = Map.groupBy(used, ({ connectionId }) => connectionId);
  const rows = [...byConnection].map(([id, tools]) => {
    const connection = connections.get(id);
    const access = connection && accessOf(connection, held);
    const names = [...new Set(tools.map(({ tool }) => tool))].sort();
    return [
      id,
      connection?.name ?? null,
      access ?? null,
      names.map(tool => [tool, connection !== undefined && isGranted(connection, tool)]),
    ];
  });
  const text = JSON.stringify(["quasit saved authority", 1, rows.map(row => JSON.stringify(row)).sort()]);
  return createHash("sha256").update(text).digest("hex");
}

const faultsOf = (of: unknown, blockers: readonly Blocker[] = []) =>
  blockers.map((blocker): Fault => ({ of, blocker }));

const ruleBlockers = (id: string, code: string | undefined): Blocker[] =>
  code === undefined ? [] : [{ code, kind: "workflow", id }];

function inputFaults({ tasks }: Situation, { id, taskId, input }: SavedWorkflow): Fault[] {
  const contract = tasks.get(taskId)?.contract;
  const code = contract ? inputFault(contract.input, input) : undefined;
  // The one thing that is wrong with the task, whatever its input is.
  return faultsOf(code === "input_without_items" ? taskId : [taskId, input], ruleBlockers(id, code));
}

function brokenProducer({ tasks }: Situation, { producer }: SavedWorkflow) {
  if (producer.kind === "schedule") {
    const { cron, timezone } = producer;
    return brokenRule(() => scheduleOf(undefined, { cron, timezone }, problem));
  }
  const { taskId: source, everyMs, settings } = producer;
  const contract = tasks.get(source)?.contract;
  if (!contract) {
    return undefined;
  }
  const sources = new Map([[source, { manifest: contract } as unknown as TaskRevision]]);
  const trigger: Trigger = { source, every: everyMs / 1000, with: settings, overlap: false };
  return brokenRule(() => triggerSource(sources, trigger, problem));
}

/** Another interval or other settings of a poll are no other source. */
const sourceOf = (producer: SavedProducer) =>
  producer.kind === "poll" ? producer.taskId : [producer.cron, producer.timezone];

/** A poll with what its source comes to, which is a part of what the workflow does. */
const effectiveProducer = (producer: SavedProducer, source: Reach | undefined): EffectiveWorkflow["producer"] =>
  producer.kind === "poll" ? { ...producer, closure: source?.closure ?? { state: "missing" } } : producer;

export function workflowState(situation: Situation, workflow: SavedWorkflow): WorkflowState {
  const { id, enabled, taskId, producer, input, overlap } = workflow;
  const target = reachOf(situation, taskId);
  const source = producer.kind === "poll" ? reachOf(situation, producer.taskId) : undefined;
  const reaches: readonly Reach[] = source ? [target, source] : [target];
  const authority = authorityOf(
    situation,
    reaches.flatMap(({ used }) => used),
  );
  return {
    effective: {
      ...{ id, enabled, taskId, closure: target.closure, input, overlap },
      producer: effectiveProducer(producer, source),
      authority,
    },
    faults: [
      ...faultsOf(taskId, target.blockers),
      ...faultsOf(sourceOf(producer), source?.blockers),
      ...inputFaults(situation, workflow),
      ...faultsOf(sourceOf(producer), ruleBlockers(id, brokenProducer(situation, workflow))),
    ],
    taskIds: distinct(reaches.flatMap(({ taskIds }) => taskIds)),
    reach: [target.closure, source?.closure, authority],
    given: encodeJson([input, producer.kind === "poll" ? producer.settings : null], Infinity),
  };
}

/** Every task that the settings name. */
export const namedTasks = ({ workflows, server }: Situation["settings"]): readonly string[] => [
  ...workflows.flatMap(({ taskId, producer }) => [taskId, ...(producer.kind === "poll" ? [producer.taskId] : [])]),
  ...(server.failureTaskId === null ? [] : [server.failureTaskId]),
];
