import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";

import { compileSchema } from "@quasit/core";

import { type JsonObject } from "../driver/contract.js";
import type { Turn, BoundOptions } from "../driver/runtime.js";

import type { Budget } from "./budget.js";
import { failedCall } from "./call-failure.js";
import { assistantMessage } from "./messages.js";
import { feedback } from "./feedback.js";
import { SUBMIT, reminder, submissionError } from "./submission.js";

const toolResult = (text: string, terminate = false) => ({
  content: [{ type: "text" as const, text }],
  details: null,
  terminate,
});

/** Reject invalid submissions before Pi can dispatch sibling actions or coerce arguments. */
export function createTools(
  options: BoundOptions,
  validators: Map<string, ReturnType<typeof compileSchema>>,
  turn: Turn,
  budget: Budget,
  finish: () => void,
) {
  const { signal, update, outputSchema } = turn;
  const validate = outputSchema === undefined ? undefined : compileSchema(outputSchema, "/outputSchema");
  const declarations = options.tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    parameters: inputSchema,
  }));
  if (outputSchema !== undefined) declarations.push({ name: SUBMIT, description: reminder, parameters: outputSchema });
  let last: AssistantMessage | undefined;
  let submitted: JsonObject | undefined;
  let batch: ToolCall[] = [];
  let rejected: string | undefined;
  const seen = new Set<string>();
  const ended = () => Boolean(budget.failure) || signal.aborted || Boolean(turn.invocation?.signal.aborted);

  // message_end is awaited before Pi prepares any call. Keep the original
  // arguments, including parse failures, independently of Pi's coercive parser.
  function inspect(message: AssistantMessage) {
    last = message;
    batch = message.content.filter(block => block.type === "toolCall");
    // A failed stream can contain partial calls that Pi will never dispatch.
    const interrupted = message.stopReason === "error" || message.stopReason === "aborted";
    const fits = budget.endMessage(JSON.stringify(message.content), interrupted ? 0 : batch.length);
    if (fits) turn.invocation?.recordMessage?.(assistantMessage(message));
    if (budget.failure || interrupted) return;
    // Pi checks for automatic compaction before session.prompt returns.
    if (batch.length === 0 && message.stopReason === "stop") {
      if (validate) budget.correct("missing");
      else finish();
    }
    rejected = submissionError(batch, message.stopReason, validate, budget);
  }
  const tools = declarations.map(({ name, description }) => ({
    name,
    label: name,
    description,
    parameters: { type: "object" },
    executionMode: "sequential" as const,
    async execute(id: string) {
      const call = batch.find(item => item.id === id && item.name === name);
      if (budget.failure || signal.aborted) return toolResult("Cancelled", true);
      if (rejected) throw new Error(rejected);
      if (!call || call.argumentsError || seen.has(id)) throw new Error("Invalid or duplicate tool call");
      seen.add(id);
      if (name === SUBMIT) {
        if (!validate || batch.length !== 1 || !validate(call.arguments)) throw new Error(reminder);
        submitted = call.arguments;
        finish();
        return toolResult("Accepted", true);
      }
      const check = validators.get(name);
      if (!check?.(call.arguments)) throw new Error(check ? feedback(check) : "Unknown tool");
      update({ type: "tool", name, status: "started" });
      try {
        const text: unknown = JSON.stringify(await turn.call(name, call.arguments));
        if (typeof text !== "string") throw new Error("Expected a JSON tool result");
        signal.throwIfAborted();
        update({ type: "tool", name, status: "finished" });
        return toolResult(text);
      } catch (error) {
        update({ type: "tool", name, status: "failed" });
        // The turn's own end, such as its timeout, cancellation or an exhausted budget, still ends the task.
        if (ended()) return toolResult("Cancelled", true);
        throw failedCall(error, turn.invocation !== undefined);
      }
    },
  }));
  return {
    tools,
    declarations,
    inspect,
    get last() {
      return last;
    },
    get submitted() {
      return submitted;
    },
  };
}
