import type { IExecuteFunctions } from "n8n-workflow";

import { ItemError } from "./item-error.js";

interface Parser {
  parse(text: string, callbacks?: undefined, mapError?: (error: Error) => Error): Promise<unknown>;
}

interface RetryChain {
  invoke(
    input: { completion: string; error: string; instructions: string },
    config: { signal: AbortSignal },
  ): Promise<unknown>;
}

export interface ConnectedParser {
  inner: Parser;
  repair?: { chain: RetryChain; instructions: string };
}

function isParser(value: unknown): value is Parser {
  return !!value && typeof value === "object" && "parse" in value && typeof value.parse === "function";
}

interface FixingParser extends Parser {
  outputParser: Parser & { getSchema(): unknown };
  getSchema(): unknown;
  getRetryChain(): RetryChain | undefined;
  getFormatInstructions(): string;
  fixPromptTemplate: { inputVariables: unknown[] };
}

// v1.3's fixing parser does not pass a signal to its retry chain or return model usage.
// Check its components up front so an incompatible host cannot silently bypass auto-fix.
function fixingParser(wrapper: Partial<FixingParser>): ConnectedParser | undefined {
  const inner = wrapper.outputParser;
  if (
    !inner ||
    !isParser(inner) ||
    typeof inner.getSchema !== "function" ||
    typeof wrapper.getSchema !== "function" ||
    typeof wrapper.getRetryChain !== "function" ||
    typeof wrapper.getFormatInstructions !== "function"
  )
    return;
  const schema = inner.getSchema();
  if (!schema || schema !== wrapper.getSchema()) return;
  const variables = wrapper.fixPromptTemplate?.inputVariables;
  if (
    !Array.isArray(variables) ||
    !variables.includes("error") ||
    variables.some(key => key !== "completion" && key !== "instructions" && key !== "error")
  )
    throw new ItemError("Auto-Fix Format requires {error} and supports only {completion}, {instructions} and {error}.");
  const chain = wrapper.getRetryChain();
  const instructions = wrapper.getFormatInstructions();
  if (typeof chain?.invoke !== "function" || typeof instructions !== "string" || !instructions.trim()) return;
  return { inner, repair: { chain, instructions } };
}

export async function connectedParser(
  context: Pick<IExecuteFunctions, "getInputConnectionData">,
  index: number,
  autoFix: unknown,
): Promise<ConnectedParser> {
  if (typeof autoFix !== "boolean") throw new ItemError("Auto-Fix Format must be a static boolean.");
  try {
    const parser = await context.getInputConnectionData("ai_outputParser", index);
    if (isParser(parser)) {
      if (autoFix) {
        const configured = fixingParser(parser);
        if (configured) return configured;
      } else if (!("getRetryChain" in parser)) return { inner: parser };
    }
  } catch (error) {
    if (error instanceof ItemError) throw error;
    // n8n errors can include data from the workflow.
  }
  if (autoFix) throw new ItemError("Check the v1.3 Auto-Fix Format wrapper, connected model and retry prompt.");
  throw new ItemError("Could not initialize the connected Structured Output Parser v1.3.");
}
