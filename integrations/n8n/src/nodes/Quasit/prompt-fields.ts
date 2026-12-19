import type { INodeProperties } from "n8n-workflow";

export const defaultTimeoutSeconds = 120;

const timeout: INodeProperties = {
  displayName: "Timeout Seconds",
  name: "timeoutSeconds",
  type: "number",
  typeOptions: { minValue: 1 },
  default: defaultTimeoutSeconds,
  description: "Maximum time the worker can spend on each prompt, including retries",
};

export const promptFields: INodeProperties[] = [
  {
    displayName: "Prompt Type",
    name: "promptType",
    type: "options",
    options: [
      { name: "Connected Chat Trigger Node", value: "auto", description: "Use chatInput from each item" },
      { name: "Define Below", value: "define" },
    ],
    default: "define",
  },
  {
    displayName: "Prompt",
    name: "prompt",
    type: "string",
    typeOptions: { rows: 8 },
    default: "",
    required: true,
    description: "Text or expression evaluated separately for each input item",
    displayOptions: { show: { promptType: ["define"] } },
  },
];

export const optionsField: INodeProperties = {
  displayName: "Options",
  name: "options",
  type: "collection",
  placeholder: "Add Option",
  default: {},
  options: [timeout],
};
