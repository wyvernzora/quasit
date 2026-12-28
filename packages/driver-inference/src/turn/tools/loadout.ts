import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";

import { compileSchema } from "@quasit/core";

import { type JsonObject } from "../../driver/contract.js";
import type { Turn, BoundOptions } from "../../driver/runtime.js";
import type { Budget } from "../budget.js";
import { SUBMIT, reminder } from "../submission.js";

import { hostTool } from "./host.js";
import { inspectMessage } from "./inspect.js";

export type Validator = ReturnType<typeof compileSchema>;

export interface ToolSetup {
  options: BoundOptions;
  validators: Map<string, Validator>;
  turn: Turn;
  budget: Budget;
  finish: () => void;
}

export interface ToolState extends ToolSetup {
  validate: Validator | undefined;
  last: AssistantMessage | undefined;
  submitted: JsonObject | undefined;
  batch: ToolCall[];
  rejected: string | undefined;
  dispatched: Set<string>;
}

/** Reject invalid submissions before Pi can dispatch sibling actions or coerce arguments. */
export function createTools(setup: ToolSetup) {
  const { outputSchema } = setup.turn;
  const validate = outputSchema === undefined ? undefined : compileSchema(outputSchema, "/outputSchema");
  const declarations = declarationsFor(setup.options, outputSchema);
  const state: ToolState = {
    ...setup,
    validate,
    last: undefined,
    submitted: undefined,
    batch: [],
    rejected: undefined,
    dispatched: new Set(),
  };
  const tools = declarations.map(({ name, description }) => hostTool(state, name, description));
  return {
    tools,
    declarations,
    inspect: (message: AssistantMessage) => {
      inspectMessage(state, message);
    },
    get last() {
      return state.last;
    },
    get submitted() {
      return state.submitted;
    },
  };
}

function declarationsFor(options: BoundOptions, outputSchema: JsonObject | undefined) {
  const declarations = options.tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    parameters: inputSchema,
  }));
  if (outputSchema !== undefined) {
    declarations.push({ name: SUBMIT, description: reminder, parameters: outputSchema });
  }
  return declarations;
}
