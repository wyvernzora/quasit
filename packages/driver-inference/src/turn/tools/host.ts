import type { ToolCall } from "@earendil-works/pi-ai";

import { type JsonObject } from "../../driver/contract.js";
import { failedCall } from "../call-failure.js";
import { feedback } from "../feedback.js";
import { SUBMIT, reminder } from "../submission.js";

import type { ToolState, Validator } from "./loadout.js";

const askedFirst =
  "This was not done, since an approval was asked for in the same turn. " +
  "Look at the answer, then call again if it is still right.";

const toolResult = (text: string, terminate = false) => ({
  content: [{ type: "text" as const, text }],
  details: null,
  terminate,
});

export function hostTool(state: ToolState, name: string, description: string) {
  const { turn, budget } = state;
  const { signal, update } = turn;
  return {
    name,
    label: name,
    description,
    parameters: { type: "object" },
    executionMode: "sequential" as const,
    async execute(id: string) {
      const call = state.batch.find(item => item.id === id && item.name === name);
      if (budget.failure || signal.aborted) {
        return toolResult("Cancelled", true);
      }
      admit(state, id, call);
      if (name === SUBMIT) {
        return acceptSubmission(state, call);
      }
      refuseAfterAsking(state, call);
      requireValidArguments(state.validators.get(name), call.arguments);
      update({ type: "tool", name, status: "started" });
      try {
        const text: unknown = JSON.stringify(await turn.call(name, call.arguments));
        if (typeof text !== "string") {
          throw new Error("Expected a JSON tool result");
        }
        signal.throwIfAborted();
        update({ type: "tool", name, status: "finished" });
        return toolResult(text);
      } catch (error) {
        update({ type: "tool", name, status: "failed" });
        // The turn's own end, such as its timeout, cancellation or an exhausted budget, still ends the task.
        if (hasEnded(state)) {
          return toolResult("Cancelled", true);
        }
        throw failedCall(error, turn.invocation !== undefined);
      }
    },
  };
}

function admit(state: ToolState, id: string, call: ToolCall | undefined): asserts call is ToolCall {
  if (state.rejected) {
    throw new Error(state.rejected);
  }
  if (!call || call.argumentsError || state.dispatched.has(id)) {
    throw new Error("Invalid or duplicate tool call");
  }
  state.dispatched.add(id);
}

function acceptSubmission(state: ToolState, call: ToolCall) {
  const { validate, batch, finish } = state;
  if (!validate || batch.length !== 1 || !validate(call.arguments)) {
    throw new Error(reminder);
  }
  state.submitted = call.arguments;
  finish();
  return toolResult("Accepted", true);
}

/** The model chose these calls before it could know what the person says. */
function refuseAfterAsking({ batch, options }: ToolState, call: ToolCall) {
  const asking = new Set(options.tools.filter(tool => tool.asksPerson === true).map(tool => tool.name));
  if (batch.slice(0, batch.indexOf(call)).some(({ name }) => asking.has(name))) {
    throw new Error(askedFirst);
  }
}

function requireValidArguments(check: Validator | undefined, args: ToolCall["arguments"]): asserts args is JsonObject {
  if (!check?.(args)) {
    throw new Error(check ? feedback(check) : "Unknown tool");
  }
}

function hasEnded({ budget, turn }: ToolState) {
  return Boolean(budget.failure) || turn.signal.aborted || Boolean(turn.invocation?.signal.aborted);
}
