import type { INodeType, INodeTypeDescription } from "n8n-workflow";

import { credentialName } from "../../credentials/QuasitApi.credentials.js";
import { testConnection } from "../../credentials/test-connection.js";

import { loadOptions } from "./load-options.js";

export class Quasit implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Quasit",
    name: "quasit",
    group: ["transform"],
    version: 1,
    description: "Select a Quasit worker, model and reasoning level",
    defaults: { name: "Quasit" },
    inputs: ["main"],
    outputs: ["main"],
    credentials: [{ name: credentialName, required: true, testedBy: "testConnection" }],
    properties: [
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
    ],
  };

  methods = { loadOptions, credentialTest: { testConnection } };

  execute(): Promise<never> {
    return Promise.reject(new Error("Quasit currently supports discovery only."));
  }
}
