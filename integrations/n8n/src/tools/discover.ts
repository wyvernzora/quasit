import { addAbortListener } from "node:events";

import type { IExecuteFunctions } from "n8n-workflow";

import type { Tool } from "@quasit/client";

import { ItemError } from "../nodes/Quasit/item-error.js";

import { inputSchema } from "./input-schema.js";
import { object } from "./json.js";

export type ToolContext = Pick<IExecuteFunctions, "getInputConnectionData">;

function* flatten(value: unknown): Generator<Record<string, unknown>> {
  if (Array.isArray(value)) {
    for (const child of value) yield* flatten(child);
  } else if (object(value)) {
    if (Array.isArray(value.tools)) yield* flatten(value.tools);
    else yield value;
  } else throw new ItemError("Expected a connected n8n tool or toolkit.");
}

// n8n owns provider cleanup. Stop waiting if a provider ignores workflow cancellation.
async function supplied(context: ToolContext, index: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const pending = context.getInputConnectionData("ai_tool", index);
  if (!signal) return pending;
  const canceled = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => {
    canceled.reject(new Error("Canceled"));
  });
  try {
    return await Promise.race([pending, canceled.promise]);
  } finally {
    listener[Symbol.dispose]();
  }
}

/** Resolve only this item's supplied tools. The provider owns selection and credentials. */
export async function discoverTools(context: ToolContext, index: number, signal?: AbortSignal) {
  const seen = new Set<string>();
  const tools = [];
  try {
    const connections = await supplied(context, index, signal);
    signal?.throwIfAborted();
    for (const source of flatten(connections ?? [])) {
      const { name, description = "" } = source;
      if (typeof name !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(name))
        throw new ItemError("Tool names must contain 1–64 letters, digits, underscores or hyphens.");
      if (name === "submit_response") throw new ItemError("The tool name submit_response is reserved.");
      // n8n supplies a no-op here. Only its engine request path can route approvals.
      if (object(source.metadata) && "gatedToolNodeName" in source.metadata)
        throw new ItemError(`Tool "${name}" requires human approval, which Quasit cannot route.`);
      if (seen.has(name)) throw new ItemError(`Duplicate connected tool "${name}".`);
      seen.add(name);
      if (seen.size > 64) throw new ItemError("Connect at most 64 tools.");
      if (typeof description !== "string" || Array.from(description).length > 4096)
        throw new ItemError(`Invalid description for tool "${name}".`);
      const schema = inputSchema(name, source.schema ?? source.inputSchema);
      const descriptor: Omit<Tool, "execute"> = { name, description, inputSchema: schema.inputSchema };
      tools.push({ descriptor, source, accepts: schema.accepts });
    }
    return tools;
  } catch (error) {
    if (error instanceof ItemError) throw error;
    throw new ItemError("Could not discover connected n8n tools.");
  }
}
