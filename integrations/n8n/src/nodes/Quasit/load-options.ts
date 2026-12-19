import type { ICredentialDataDecryptedObject, INode, INodePropertyOptions } from "n8n-workflow";

import { credentialName } from "../../credentials/QuasitApi.credentials.js";
import { discover } from "../../discovery.js";

export interface Context {
  getNode(): Pick<INode, "credentials">;
  getCredentials(name: string): Promise<ICredentialDataDecryptedObject>;
  getCurrentNodeParameter(name: string): unknown;
}

function choice(value: string): INodePropertyOptions {
  return { name: value, value };
}

async function credentials(context: Context) {
  try {
    return await context.getCredentials(credentialName);
  } catch {
    if (!context.getNode().credentials?.[credentialName]) throw new Error("Select a Quasit credential.");
    throw new Error("n8n could not read the selected Quasit credential. Check its settings and expressions.");
  }
}

async function getWorkers(this: Context) {
  const workers = await discover(await credentials(this), client => client.listWorkers());
  return workers.map(worker => choice(worker.id));
}

async function getModels(this: Context) {
  const worker = this.getCurrentNodeParameter("worker");
  if (typeof worker !== "string" || !worker) return [];
  const models = await discover(await credentials(this), client => client.listModels(worker));
  return models.map(model => choice(model.id));
}

/** Re-read the selected worker's catalog, even when another worker advertises the same model ID. */
async function getReasoningEfforts(this: Context) {
  const worker = this.getCurrentNodeParameter("worker");
  const model = this.getCurrentNodeParameter("model");
  if (typeof worker !== "string" || !worker || typeof model !== "string" || !model) return [];
  const models = await discover(await credentials(this), client => client.listModels(worker));
  const selected = models.find(entry => entry.id === model);
  if (!selected) throw new Error("Model unavailable. Select a model again.");
  return [{ name: "Worker Default", value: "" }, ...selected.reasoningEfforts.map(choice)];
}

export const loadOptions = { getWorkers, getModels, getReasoningEfforts };
