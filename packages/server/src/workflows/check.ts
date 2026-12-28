import { isDeepStrictEqual } from "node:util";

import { trigger as triggerShape } from "@quasit/catalog";
import { type Json, type JsonObject, pinSchema, type TaskRevision } from "@quasit/core";

import { defaultZone } from "../triggers/schedule-settings.js";
import { property, triggerSource } from "../triggers/source.js";
import type { ServerTrigger } from "../triggers/server-trigger.js";

/** A rule an enabled workflow breaks: its error code, the JSON Pointer of what breaks it, and the rule at that path. */
export class WorkflowProblem extends Error {
  constructor(
    readonly code: string,
    readonly path: string,
    rule: string,
  ) {
    super(rule + " at " + path);
  }
}

/** Where the state of the workflow with this ID is kept for its source, so another source never gets its cursor. */
export const stateKey = (id: string, source: string) => id + "#" + source;

/** A workflow that cannot run over the tasks it was checked against, at its index in the document. */
export interface BrokenWorkflow {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly problem: WorkflowProblem;
}

type Tasks = ReadonlyMap<string, TaskRevision>;

/**
 * A trigger at `path` checked for its shape, with its defaults spelled out, a schedule's time zone included, so that a
 * default spelled out or left out is no change to it.
 */
function shapedTrigger(value: Json | undefined, path: string) {
  const shaped = triggerShape(value ?? null, path);
  return shaped.source === "schedule" ? { ...shaped, with: { timezone: defaultZone, ...shaped.with } } : shaped;
}

/** What a workflow does, its defaults spelled out: its name and its folder change none of it. */
const action = ({ task, trigger, input, enabled }: JsonObject) => [
  task,
  shapedTrigger(trigger, "/trigger"),
  input ?? {},
  enabled === true,
];

/** Whether two workflows, either of which may be missing, do the same. */
export const sameAction = (one?: JsonObject, other?: JsonObject) =>
  isDeepStrictEqual(one && action(one), other && action(other));

/**
 * The trigger of one workflow, at the JSON Pointer `at`, whose shape is checked: its task exists and declares `items`
 * in its input, which receives the fixed input as a tool binding's target receives its pinned values, the fixed input
 * holds no `items`, the schema requires nothing more, and the trigger's source fits it. No message names a value.
 */
export function workflowTrigger(tasks: Tasks, workflow: JsonObject, at: string): ServerTrigger {
  const fail = (code: string, field: string, rule: string) => new WorkflowProblem(code, at + field, rule);
  const { id, name, task } = workflow as { id: string; name: string; task: string };
  const manifest = tasks.get(task)?.manifest;
  if (!manifest) throw fail("unknown_task", "/task", "Unknown task");
  if (property(manifest.input, "items") === undefined)
    throw fail("input_without_items", "/task", "The input schema of the task declares no items property");
  const input = (workflow.input ?? {}) as JsonObject;
  if (Object.hasOwn(input, "items"))
    throw fail("input_holds_items", "/input", "The fixed input holds items, which only the trigger supplies");
  let schema = manifest.input;
  try {
    if (Object.keys(input).length) schema = pinSchema(manifest.input, input).input;
  } catch {
    throw fail("input_refused", "/input", "The input schema of the task refuses the fixed input");
  }
  const required = Array.isArray(schema.required) ? schema.required : [];
  if (required.some(key => key !== "items"))
    throw fail("input_incomplete", "/input", "The input schema of the task requires a property the input does not fix");
  const trigger = shapedTrigger(workflow.trigger, at + "/trigger");
  const source = triggerSource(tasks, trigger, (code, field, rule) => fail(code, "/trigger" + field, rule));
  const identity = { id, name, task, input, overlap: trigger.overlap, config: [task, input, { ...trigger }] };
  if ("schedule" in source) return { ...identity, schedule: source.schedule };
  return { ...identity, ...source, stateKey: stateKey(id, source.source) };
}

/**
 * The triggers of the enabled workflows that pass the checks over `tasks`, and the enabled ones that do not, each with
 * the first rule it breaks, at its path under `/settings/workflows`. A disabled workflow is neither: one that passes is
 * `idle`, a trigger that runs no timer, and one that does not is left out.
 */
export function workflowTriggers(workflows: readonly JsonObject[], tasks: Tasks) {
  const triggers: ServerTrigger[] = [];
  const idle: ServerTrigger[] = [];
  const broken: BrokenWorkflow[] = [];
  for (const [index, workflow] of workflows.entries()) {
    const enabled = workflow.enabled === true;
    try {
      (enabled ? triggers : idle).push(workflowTrigger(tasks, workflow, "/settings/workflows/" + String(index)));
    } catch (problem) {
      if (!(problem instanceof WorkflowProblem)) throw problem;
      const { id, name } = workflow as { id: string; name: string };
      if (enabled) broken.push({ index, id, name, problem });
    }
  }
  return { triggers, idle, broken };
}
