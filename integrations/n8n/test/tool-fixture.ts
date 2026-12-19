import { createRequire } from "node:module";

import { z } from "zod";

const require = createRequire(import.meta.url);
const { jsonSchemaToZod } = require("@n8n/json-schema-to-zod") as typeof import("@n8n/json-schema-to-zod");
const { generateZodSchema } = require("n8n-workflow") as typeof import("n8n-workflow");

// Model the supplyData boundary. n8n prefixes MCP names and filters the list upstream.
export function mcp(version: 1.2 | 1.3, server: string, selected?: string[]) {
  const tools = ["read", "list"]
    .filter(name => !selected || selected.includes(name))
    .map(name => ({
      name: server + "_" + name,
      description: `MCP ${String(version)} ${name}`,
      schema: jsonSchemaToZod({
        type: "object",
        properties: {
          id: { type: "string", pattern: "^item-[0-9]+$", description: "Record ID" },
          rows: { type: "array", minItems: 1, items: { type: "array", items: { type: "integer", minimum: 1 } } },
          status: { enum: ["new", "done"], nullable: true },
          note: { type: ["string", "null"] },
        },
        required: ["id", "status"],
        additionalProperties: false,
      }),
    }));
  return { tools };
}

// Data Table Tool v1.1 gets a DynamicStructuredTool from n8n's node-as-tool wrapper.
export function dataTable(description: string) {
  const id = generateZodSchema({ key: "id", type: "number", description: "Row ID" });
  return { name: "Data_Table", description, schema: z.object({ id }).required() };
}
