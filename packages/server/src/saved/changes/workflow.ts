import type { Json, JsonObject } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";

/** A schedule, its time zone spelled out. */
export interface ScheduleProducer {
  readonly kind: "schedule";
  readonly cron: string;
  readonly timezone: string;
}

/** A source task that is polled every `everyMs`. */
export interface PollProducer {
  readonly kind: "poll";
  readonly taskId: string;
  readonly everyMs: number;
  readonly settings: JsonObject;
  /** The digest of everything that the source task can execute. */
  readonly closure: string;
}

/**
 * What a workflow does under one activation, its defaults spelled out. IDs and digests are opaque and compared as text.
 * Any further property, such as the workflow's name, is not compared.
 */
export interface EffectiveWorkflow {
  readonly id: string;
  readonly enabled: boolean;
  /** The task it starts. */
  readonly taskId: string;
  /** The digest of everything that the task can execute. */
  readonly closure: string;
  readonly producer: ScheduleProducer | PollProducer;
  readonly input: JsonObject;
  readonly overlap: boolean;
  /**
   * The digest of what the task and its source may do, as which accounts and at which destinations. A new credential
   * for the same account must leave it as it was.
   */
  readonly authority: string;
}

/** Which of a workflow's two generations one activation advances. */
export interface WorkflowChange {
  /** What was decided for the workflow before is no longer what it would do. */
  readonly action: boolean;
  /** Its timer starts anew, and no instant before the change is its to fire. */
  readonly timer: boolean;
}

/** What fires, for which task. A source's closure is left out: another body is no reason to restart a timer. */
function triggerDefinition({ id, taskId, producer }: EffectiveWorkflow): Json {
  const target = [id, taskId, producer.kind];
  return producer.kind === "schedule"
    ? [...target, producer.cron, producer.timezone]
    : [...target, producer.taskId, producer.everyMs, producer.settings];
}

const timerOf = (workflow: EffectiveWorkflow): Json => [triggerDefinition(workflow), workflow.enabled];

const actionOf = (workflow: EffectiveWorkflow): Json => [
  triggerDefinition(workflow),
  workflow.closure,
  workflow.producer.kind === "poll" ? workflow.producer.closure : null,
  workflow.input,
  workflow.overlap,
  workflow.authority,
];

/** Key order and the sign of a zero count: a task can tell them apart. */
const differ = (one: Json, other: Json) => encodeJson(one, Infinity) !== encodeJson(other, Infinity);

/**
 * What one activation changes for one workflow, which is undefined where it does not exist. Every activation has to be
 * compared with the one before it: two that are further apart can be equal though one between them was not.
 */
export function workflowChange(previous?: EffectiveWorkflow, next?: EffectiveWorkflow): WorkflowChange {
  if (!previous || !next) {
    const exists = previous !== next;
    return { action: exists, timer: exists };
  }
  return { action: differ(actionOf(previous), actionOf(next)), timer: differ(timerOf(previous), timerOf(next)) };
}
