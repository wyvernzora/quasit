# Connected tools

The discovery adapter reads the current item's `ai_tool` connections from n8n. It accepts individual tools, arrays and toolkits with a `tools` array. The provider controls selection, naming and expression evaluation. Quasit keeps the supplied names, order and descriptions. Only the name, description and input schema go into each SDK descriptor. An empty list is valid.

Use up to 64 distinct tool names of 1–64 ASCII letters, digits, underscores or hyphens. The worker reserves `submit_response`. Rename conflicting tools in n8n. Dotted names such as `orders.read` are invalid. Choose an MCP tool that exposes a compatible name. Human approval toolkits require n8n engine requests and are rejected before inference.

## Input schemas

Use object-root draft-07 schemas from the [worker subset](../../README.md) or compatible Zod 3 schemas. The adapter reads `schema` or `inputSchema`. Required, optional and nullable fields are independent. For example, a required nullable enum must be present and accepts either a listed value or `null`. Arrays can nest. Strict and stripping Zod objects advertise closed inputs, so extra fields fail validation before a tool can drop them. Passthrough objects allow additional keys and catchalls validate their values.

The adapter uses `zod-to-json-schema` and checks the converted schema with strict Ajv. It rejects unsupported features such as defaults, coercion, custom refinements, transforms, references and general unions. Errors identify the tool and schema path. Simplify the field in the provider instead of substituting an unconstrained schema. Keep patterns and schemas under workflow-author control. Review MCP definitions before connecting a server. The adapter can validate only the definition n8n supplies.

Check MCP fields for defaults and formats such as `email` or `uuid`. If n8n exposes those constraints, conversion fails before a run. Zod 3 string lengths count UTF-16 code units while the worker counts Unicode code points. Nonempty strings are supported. For other length bounds use a full identifier pattern such as `^item-[0-9]+$` that excludes surrogate pairs. The adapter rejects unsupported bounds and flagless patterns such as `^.$` that could change meaning in Unicode mode. Explicit Unicode regexes and direct JSON Schema patterns already use the worker's matching mode.

The discovery tests simulate MCP Client Tool v1.2 and v1.3 toolkits and Data Table Tool v1.1 using n8n's JSON Schema conversion and `$fromAI` helpers. They need no provider credentials or live tables.
