# Connected tools

The discovery adapter reads the current item's `ai_tool` connections from n8n. It accepts individual tools, arrays and toolkits with a `tools` array. The provider controls selection, naming and expression evaluation. Quasit keeps the supplied names, order and descriptions. Only the name, description and input schema go into each SDK descriptor. An empty list is valid.

Use up to 64 distinct tool names of 1–64 ASCII letters, digits, underscores or hyphens. The worker reserves `submit_response`. Rename conflicting tools in n8n. Dotted names such as `orders.read` are invalid. Choose an MCP tool that exposes a compatible name. Human approval toolkits require n8n engine requests and are rejected before inference.

## Input schemas

Use object-root draft-07 schemas from the [worker subset](../../README.md) or compatible Zod 3 schemas. The adapter reads `schema` or `inputSchema`. Required, optional and nullable fields are independent. For example, a required nullable enum must be present and accepts either a listed value or `null`. Arrays can nest. Strict and stripping Zod objects advertise closed inputs, so extra fields fail validation before a tool can drop them. Passthrough objects allow additional keys and catchalls validate their values.

The adapter uses `zod-to-json-schema` and checks the converted schema with strict Ajv. It rejects unsupported features such as defaults, coercion, custom refinements, transforms, references and general unions. Errors identify the tool and schema path. Simplify the field in the provider instead of substituting an unconstrained schema. Keep patterns and schemas under workflow-author control. Review MCP definitions before connecting a server. The adapter can validate only the definition n8n supplies.

Check MCP fields for defaults and formats such as `email` or `uuid`. If n8n exposes those constraints, conversion fails before a run. Zod 3 string lengths count UTF-16 code units while the worker counts Unicode code points. Nonempty strings are supported. For other length bounds use a full identifier pattern such as `^item-[0-9]+$` that excludes surrogate pairs. The adapter rejects unsupported bounds and flagless patterns such as `^.$` that could change meaning in Unicode mode. Explicit Unicode regexes and direct JSON Schema patterns already use the worker's matching mode.

The discovery tests simulate MCP Client Tool v1.2 and v1.3 toolkits and Data Table Tool v1.1 using n8n's JSON Schema conversion and `$fromAI` helpers. They need no provider credentials or live tables.

## Running tools

Connect an MCP Client Tool or a Data Table Tool to **Tools** on the Quasit node. For MCP, select the tools in the provider and check their exposed names. For Data Table, restrict the operation and table in n8n and expose only the intended arguments through `$fromAI`. Keep credentials and permission checks in the connected tool. Only connect tools that the workflow is authorized to run.

### Multiple items

n8n can render a Data Table Tool v1.1 description for the current item while its callback still reads the first item's fields. Quasit checks enabled tool parameters before any call in a multi-item batch. Use static settings and direct placeholders with literal arguments such as `={{ $fromAI('id', 'Key', 'number') }}`. A manual Data Table description can refer to the current item. MCP Client Tool v1.2 and v1.3 resolve their settings and tool selection at discovery for each item.

For other expressions, including nested `$json` references, mixed templates and computed placeholder arguments, use **Loop Over Items** with **Batch Size** set to **1**. Quasit rejects multi-item configurations it cannot verify. Use the same loop for large MCP batches because n8n keeps each item's MCP connection open until the node finishes.

### Results and failures

Tools work with both explicit output schemas and connected structured parsers. The worker rejects an entire batch that mixes `submit_response` with a tool call before invoking any tools in that batch. [Parser repair](../../README.md#optional-parser-repair) uses the remaining item deadline and never repeats a tool call. Worker usage stays in `usage` and a successful repair adds `repairUsage` to that item.

For each item the node resolves a fresh set of callbacks. It checks the model's original arguments locally against the advertised schema and, when available, the native Zod schema. It calls the first available method in order of preference, `invoke`, `call`, then `func`. JSON values and text pass through as supplied, including JSON encoded as text. Exceptions and explicit tool error results fail the item with a generic diagnostic. The n8n MCP Client Tool can return errors as ordinary text, which the adapter cannot distinguish from successful text. Ensure the provider returns only data suitable for the model.

Cancellation stops new calls, signals the running tool and discards late replies. A tool can ignore the signal. A timeout, failure or disconnect can leave a write's outcome unknown. **Check the destination before retrying.** Quasit never reconnects to replay a call or retries it with another method. Separate model calls, n8n retry settings and provider retries can still repeat actions. Use idempotent operations for writes and review retry settings before enabling them.
