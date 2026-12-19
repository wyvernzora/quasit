import type { JsonObject } from "@quasit/client";

import type { ConnectedParser } from "./connected-parser.js";
import { ItemError } from "./item-error.js";
import { parseEnvelope } from "./parser-envelope.js";
import { awaitParser } from "./parser-cancellation.js";
import { repairUsage } from "./repair-usage.js";

class ParseFailure extends Error {}

async function parse({ inner, repair }: ConnectedParser, completion: string, signal: AbortSignal, deadline: number) {
  try {
    if (!repair) return { parsed: await parseEnvelope(inner, completion) };
    // As in n8n, only failures mapped by the structured parser are eligible for a retry.
    const parsed = await parseEnvelope(inner, completion, undefined, error => new ParseFailure(error.message));
    return { parsed };
  } catch (error) {
    if (!repair || !(error instanceof ParseFailure))
      throw new ItemError("The Structured Output Parser rejected the submission.");
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw new ItemError("Quasit output parsing timed out.", { cause: error });
    const input = { completion, error: error.message, instructions: repair.instructions };
    try {
      const reply = await repair.chain.invoke(input, { signal });
      signal.throwIfAborted();
      // Text completion models return a string without chat message usage metadata.
      const message = typeof reply === "string" ? { text: reply } : reply;
      if (!message || typeof message !== "object" || !("text" in message) || typeof message.text !== "string")
        throw new Error("Missing repair message text", { cause: error });
      const parsed = await parseEnvelope(inner, message.text);
      return { parsed, repairUsage: repairUsage(message) };
    } catch {
      throw new ItemError("The Structured Output Parser could not repair the submission.");
    }
  }
}

// Race even hosts that ignore cancellation. Late completions must not start another step.
export async function parseSubmission(
  parser: ConnectedParser,
  output: JsonObject,
  deadline: number,
  cancellation?: AbortSignal,
) {
  const remaining = Math.ceil(deadline - performance.now());
  const timeout = new ItemError("Quasit output parsing timed out.");
  cancellation?.throwIfAborted();
  if (remaining <= 0) throw timeout;
  const timer = AbortSignal.timeout(remaining);
  const signal = cancellation ? AbortSignal.any([timer, cancellation]) : timer;
  try {
    const result = await awaitParser(signal, () => parse(parser, JSON.stringify({ output }), signal, deadline));
    if (performance.now() >= deadline) throw timeout;
    return result;
  } catch (error) {
    if (timer.aborted) throw timeout;
    throw error;
  }
}
