import type { INodeInputConfiguration, INodeProperties } from "n8n-workflow";

export const parserType = "@n8n/n8n-nodes-langchain.outputParserStructured";

export const parserInput: INodeInputConfiguration = {
  type: "ai_outputParser",
  displayName: "Output Parser",
  maxConnections: 1,
  filter: { nodes: [parserType] },
};

export const outputFields: INodeProperties[] = [
  {
    displayName: "Output Format",
    name: "outputMode",
    type: "options",
    noDataExpression: true,
    default: "text",
    options: [
      { name: "Text", value: "text" },
      { name: "JSON Schema", value: "schema" },
      {
        name: "Connected Structured Output Parser",
        value: "parser",
        description: "Connect one v1.3 parser with a manual JSON Schema",
      },
    ],
  },
  {
    displayName: "JSON Schema",
    name: "outputSchema",
    type: "json",
    required: true,
    noDataExpression: true,
    default: "",
    typeOptions: { rows: 10 },
    displayOptions: { show: { outputMode: ["schema"] } },
    description: "Static object-root JSON Schema for the submitted value, without an output wrapper",
  },
];
