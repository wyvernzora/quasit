import { codes, compileForeignSchema, compileSchema, QuasitError } from "@quasit/core";

import type { Tool } from "../driver/contract.js";
import type { BoundTool } from "../driver/runtime.js";
import { SUBMIT } from "../turn/submission.js";

/** Validate and copy a host tool, so a bad request fails before it waits and later edits cannot reach the model. */
export function snapshot(tool: Tool, index: number): BoundTool {
  const { name, description, inputSchema, schemaTier, asksPerson } = tool;
  if (typeof name !== "string" || name === SUBMIT || !/^[a-zA-Z0-9_-]{1,64}$/.test(name)) {
    throw new QuasitError(codes.invalid, "Invalid or reserved tool name");
  }
  if (typeof description !== "string" || description.length > 4096 || typeof tool.execute !== "function") {
    throw new QuasitError(codes.invalid, "Invalid tool description or callback");
  }
  const schema = structuredClone(inputSchema);
  const compile = schemaTier === "foreign" ? compileForeignSchema : compileSchema;
  const validate = compile(schema, `/tools/${String(index)}/inputSchema`);
  return { name, description, inputSchema: schema, schemaTier, asksPerson, execute: tool.execute.bind(tool), validate };
}
