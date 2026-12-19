import type { IExecuteFunctions } from "n8n-workflow";

import { compileSchema, type JsonObject } from "@quasit/client";

import { ItemError } from "./item-error.js";
import { parserType } from "./output-fields.js";

type Context = Pick<IExecuteFunctions, "getNode" | "getParentNodes" | "getInputConnectionData">;

interface Parser {
  parse(text: string): Promise<unknown>;
}

export interface OutputFormat {
  outputSchema: JsonObject;
  validate: (value: unknown) => value is JsonObject;
  parser: Parser | undefined;
}

// n8n evaluates nested parameter values in saved objects, but JSON text is one parameter.
function hasExpression(value: unknown): boolean {
  if (typeof value === "string") return value.startsWith("=");
  return !!value && typeof value === "object" && Object.values(value).some(hasExpression);
}

function readSchema(raw: unknown) {
  const value = raw && typeof raw === "object" ? JSON.stringify(raw) : raw;
  if (typeof value !== "string" || !value.trim() || hasExpression(raw) || value.trimStart().startsWith("{{"))
    throw new ItemError("Provide a static JSON Schema without expressions.");
  let schema: unknown;
  try {
    schema = JSON.parse(value);
  } catch {
    throw new ItemError("The output schema must be valid JSON.");
  }
  if (!schema || typeof schema !== "object" || Array.isArray(schema))
    throw new ItemError("The output schema must be a JSON object.");
  const outputSchema = schema as JsonObject;
  return { outputSchema, validate: compileSchema(outputSchema, "/outputSchema") };
}

async function connectedParser(context: Context, index: number): Promise<Parser> {
  try {
    const parser = await context.getInputConnectionData("ai_outputParser", index);
    if (parser && typeof parser === "object" && "parse" in parser && typeof parser.parse === "function")
      return parser as Parser;
  } catch {
    // n8n errors can include data from the workflow.
  }
  throw new ItemError("Could not initialize the connected Structured Output Parser v1.3.");
}

// Use the original manual schema. Round-tripping the parser's generated schema can lose constraints.
export async function outputFormat(context: Context, index: number): Promise<OutputFormat | undefined> {
  const { name, parameters } = context.getNode();
  const { outputMode = "text", outputSchema } = parameters;
  const parents = context
    .getParentNodes(name, {
      connectionType: "ai_outputParser",
      depth: 1,
      includeNodeParameters: true,
    })
    .filter(node => !node.disabled);
  if (outputMode !== "parser" && parents.length)
    throw new ItemError("Disconnect the output parser or select Connected Structured Output Parser.");
  if (outputMode !== "schema" && outputSchema) throw new ItemError("Clear the explicit schema or select JSON Schema.");
  if (outputMode === "text") return;
  if (outputMode === "schema") return { ...readSchema(outputSchema), parser: undefined };
  if (outputMode !== "parser") throw new ItemError("Select a valid output format.");
  const [parent] = parents;
  if (!parent || parents.length !== 1) throw new ItemError("Connect exactly one enabled Structured Output Parser.");
  if (parent.type !== parserType || parent.typeVersion !== 1.3)
    throw new ItemError("Only Structured Output Parser v1.3 is supported.");
  if (parent.parameters?.schemaType !== "manual")
    throw new ItemError("Select Define using JSON Schema on the Structured Output Parser.");
  if (parent.parameters.autoFix) throw new ItemError("Disable Auto-Fix Format on the Structured Output Parser.");
  const schema = readSchema(parent.parameters.inputSchema);
  return { ...schema, parser: await connectedParser(context, index) };
}
