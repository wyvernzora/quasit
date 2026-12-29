import type { Tool } from "@quasit/api";

import type { ContractsAnswer } from "../../tasks/may-call.js";
import { fieldsOf, isSchema, propertiesOf } from "../../schema-form/fields.js";

const taskTools = (contracts: ContractsAnswer) => contracts.tools.filter(tool => tool.kind === "task");

/** The tasks a workflow can start: those whose input schema declares `items`. */
export const startable = (contracts: ContractsAnswer) =>
  taskTools(contracts)
    .filter(tool => "items" in propertiesOf(tool.input))
    .map(tool => tool.name);

/** The tasks a workflow can poll: those whose output schema declares `items` as an array. */
export const pollable = (contracts: ContractsAnswer) =>
  taskTools(contracts)
    .filter(tool => {
      const items = propertiesOf(tool.output).items;
      return isSchema(items) && items.type === "array";
    })
    .map(tool => tool.name);

/** A task's input schema, `undefined` when the contracts list no such task. */
export const inputOf = (contracts: ContractsAnswer, task: string): Tool["input"] | undefined =>
  taskTools(contracts).find(tool => tool.name === task)?.input;

/**
 * The fields of a workflow's fixed input, `stored` as it is: its task's input but `items`, `undefined` for one JSON
 * text, as for a task the contracts lack.
 */
export function inputFields(
  contracts: ContractsAnswer,
  task: string,
  stored: Readonly<Record<string, unknown>> | undefined,
) {
  const input = inputOf(contracts, task);
  return input === undefined ? undefined : fieldsOf(input, stored, ["items"]);
}

/**
 * The fields of a poll's settings, `stored` as they are: what its source declares under `settings`, none when it
 * declares nothing, `undefined` for one JSON text, as for a source the contracts lack.
 */
export function settingsFields(
  contracts: ContractsAnswer,
  source: string,
  stored: Readonly<Record<string, unknown>> | undefined,
) {
  const input = inputOf(contracts, source);
  return input === undefined
    ? undefined
    : fieldsOf(propertiesOf(input).settings ?? { additionalProperties: false }, stored);
}
