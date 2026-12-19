import type { INodeExecutionData } from "n8n-workflow";

import { defaultTimeoutSeconds } from "./prompt-fields.js";

export interface Parameters {
  getNodeParameter(name: string, index: number, fallback?: unknown): unknown;
}

function timeoutMs(options: unknown) {
  if (!options || typeof options !== "object" || Array.isArray(options)) throw new Error("Invalid Quasit options.");
  const value = "timeoutSeconds" in options ? options.timeoutSeconds : defaultTimeoutSeconds;
  const seconds = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds < 1)
    throw new Error("Enter a positive whole number of seconds for the timeout.");
  return seconds * 1000;
}

/** Let n8n evaluate expressions at the current index and preserve the rendered text verbatim. */
export function itemInput(context: Parameters, item: INodeExecutionData, index: number) {
  function parameter(name: string, fallback: unknown) {
    try {
      return context.getNodeParameter(name, index, fallback);
    } catch {
      throw new Error(`n8n could not evaluate the ${name} parameter.`);
    }
  }

  const type = parameter("promptType", "define");
  if (type !== "define" && type !== "auto") throw new Error("Select a valid prompt type.");
  const prompt = type === "auto" ? item.json.chatInput : parameter("prompt", "");
  if (typeof prompt !== "string" || !prompt.trim())
    throw new Error(type === "auto" ? "Expected a non-empty string in chatInput." : "Enter a non-empty text prompt.");

  const worker = parameter("worker", "");
  const model = parameter("model", "");
  const effort = parameter("reasoningEffort", "");
  if (typeof worker !== "string" || !worker.trim()) throw new Error("Select a Quasit worker.");
  if (typeof model !== "string" || !model.trim()) throw new Error("Select a Quasit model.");
  if (typeof effort !== "string") throw new Error("Select a valid reasoning effort.");
  return { index, worker, model, effort, prompt, timeoutMs: timeoutMs(parameter("options", {})) };
}
