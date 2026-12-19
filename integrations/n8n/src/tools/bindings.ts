import { parse } from "acorn";
import type { IExecuteFunctions } from "n8n-workflow";

import { ItemError } from "../nodes/Quasit/item-error.js";

import type { ToolContext } from "./discover.js";

export type CallbackContext = ToolContext & Pick<IExecuteFunctions, "getNode" | "getInputData" | "getParentNodes">;

// Recognize a single direct placeholder, including n8n's generated comment.
// Never evaluate expressions or assume a call containing $fromAI is independent of the item.
function placeholder(value: string) {
  const expression = value.slice(1).trim();
  if (!expression.startsWith("{{") || !expression.endsWith("}}")) return false;
  const inner = expression.slice(2, -2);
  if (inner.includes("{{") || inner.includes("}}")) return false;
  try {
    const { body } = parse(inner, { ecmaVersion: "latest" });
    const statement = body[0];
    if (body.length !== 1 || statement?.type !== "ExpressionStatement") return false;
    const call = statement.expression;
    return (
      call.type === "CallExpression" &&
      call.callee.type === "Identifier" &&
      call.callee.name === "$fromAI" &&
      call.arguments.length > 0 &&
      call.arguments.every(arg => {
        // The n8n editor uses backticks even for an empty description.
        if (arg.type === "TemplateLiteral") return arg.expressions.length === 0;
        return arg.type === "Literal" && ["string", "boolean", "number"].includes(typeof arg.value);
      })
    );
  } catch {
    return false;
  }
}

function independent(value: unknown): boolean {
  if (typeof value === "string") return !value.startsWith("=") || placeholder(value);
  if (value && typeof value === "object") return Object.values(value).every(independent);
  return true;
}

/** n8n's execute-style callbacks evaluate parameters at index zero, even when
 * supplyData was requested for another item. Check all providers before the first call. */
export function checkBindings(context: CallbackContext) {
  if (context.getInputData().length <= 1) return;
  const parents = context.getParentNodes(context.getNode().name, {
    includeNodeParameters: true,
    connectionType: "ai_tool",
    depth: 1,
  });
  for (const { type, typeVersion, disabled, parameters } of parents) {
    if (disabled) continue;
    // These MCP versions resolve configuration and tool selection in supplyData(itemIndex).
    if (type === "@n8n/n8n-nodes-langchain.mcpClientTool" && [1.2, 1.3].includes(typeVersion)) continue;
    // n8n resolves the manual Data Table description at discovery, before execute.
    const table = type === "n8n-nodes-base.dataTableTool" && typeVersion === 1.1;
    if (
      parameters &&
      Object.entries(parameters).every(([key, value]) => (table && key === "toolDescription") || independent(value))
    )
      continue;
    throw new ItemError(
      "A connected tool may use the first item's data for every call. Use Loop Over Items with Batch Size 1, or use static settings and simple $fromAI arguments.",
    );
  }
}
