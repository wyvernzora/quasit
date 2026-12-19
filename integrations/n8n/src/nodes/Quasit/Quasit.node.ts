import type { INodeType, INodeTypeDescription } from "n8n-workflow";

import { credentialName } from "../../credentials/QuasitApi.credentials.js";
import { testConnection } from "../../credentials/test-connection.js";

import { outputFields, parserInput } from "./output-fields.js";
import { execute } from "./execute.js";
import { optionsField, promptFields } from "./prompt-fields.js";
import { loadOptions } from "./load-options.js";

export class Quasit implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Quasit",
    name: "quasit",
    group: ["transform"],
    version: 1,
    description: "Run an independent Quasit prompt for each input item",
    defaults: { name: "Quasit" },
    inputs: ["main", parserInput, { type: "ai_tool", displayName: "Tools", required: false }],
    outputs: ["main"],
    credentials: [{ name: credentialName, required: true, testedBy: "testConnection" }],
    properties: [
      ...promptFields,
      {
        displayName: "Worker",
        name: "worker",
        type: "options",
        required: true,
        noDataExpression: true,
        default: "",
        typeOptions: { loadOptionsMethod: "getWorkers" },
      },
      {
        displayName: "Model",
        name: "model",
        type: "options",
        required: true,
        noDataExpression: true,
        default: "",
        typeOptions: { loadOptionsMethod: "getModels", loadOptionsDependsOn: ["worker"] },
      },
      {
        displayName: "Reasoning Effort",
        name: "reasoningEffort",
        type: "options",
        noDataExpression: true,
        default: "",
        typeOptions: { loadOptionsMethod: "getReasoningEfforts", loadOptionsDependsOn: ["worker", "model"] },
        description: "Worker Default leaves the reasoning level unset",
      },
      ...outputFields,
      optionsField,
    ],
  };

  methods = { loadOptions, credentialTest: { testConnection } };

  execute = execute;
}
