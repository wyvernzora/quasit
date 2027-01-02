import type { Json, JsonObject } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";

/**
 * What a task comes to under one activation. Only a whole one has a digest, so that neither one that is gone nor one
 * that lacks something can be taken for what could be executed, now or before.
 */
export type Executable =
  /** Everything that it can execute, by its digest. */
  | { readonly state: "whole"; readonly digest: string }
  /** It is there, but it or a task that it reaches cannot be executed as it is. */
  | { readonly state: "broken" }
  /** There is no such task. */
  | { readonly state: "missing" };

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
  readonly closure: Executable;
}

/**
 * What an automation does under one activation, its defaults spelled out. IDs and digests are opaque and compared as
 * text. Any further property, such as the automation's name, is not compared.
 */
export interface EffectiveAutomation {
  readonly id: string;
  readonly enabled: boolean;
  /** The task it starts. */
  readonly taskId: string;
  readonly closure: Executable;
  readonly producer: ScheduleProducer | PollProducer;
  readonly input: JsonObject;
  readonly overlap: boolean;
  /**
   * The digest of what the task and its source may do, as which accounts and at which destinations. A new credential
   * for the same account must leave it as it was.
   */
  readonly authority: string;
}

/** Which of an automation's two generations one activation advances. */
export interface AutomationChange {
  /** What was decided for the automation before is no longer what it would do. */
  readonly action: boolean;
  /** Its timer starts anew, and no instant before the change is its to fire. */
  readonly timer: boolean;
}

/** What fires, for which task. A source's closure is left out: another body is no reason to restart a timer. */
function triggerDefinition({ id, taskId, producer }: EffectiveAutomation): Json {
  const target = [id, taskId, producer.kind];
  return producer.kind === "schedule"
    ? [...target, producer.cron, producer.timezone]
    : [...target, producer.taskId, producer.everyMs, producer.settings];
}

const timerOf = (automation: EffectiveAutomation): Json => [triggerDefinition(automation), automation.enabled];

const actionOf = (automation: EffectiveAutomation): Json => [
  triggerDefinition(automation),
  automation.closure,
  automation.producer.kind === "poll" ? automation.producer.closure : null,
  automation.input,
  automation.overlap,
  automation.authority,
];

/** Key order and the sign of a zero count: a task can tell them apart. */
const differ = (one: Json, other: Json) => encodeJson(one, Infinity) !== encodeJson(other, Infinity);

/**
 * What one activation changes for one automation, which is undefined where it does not exist. Every activation has to
 * be compared with the one before it: two that are further apart can be equal though one between them was not.
 */
export function automationChange(previous?: EffectiveAutomation, next?: EffectiveAutomation): AutomationChange {
  if (!previous || !next) {
    const exists = previous !== next;
    return { action: exists, timer: exists };
  }
  return { action: differ(actionOf(previous), actionOf(next)), timer: differ(timerOf(previous), timerOf(next)) };
}
