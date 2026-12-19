import type { ICredentialDataDecryptedObject, INode } from "n8n-workflow";

import { credentialName } from "./QuasitApi.credentials.js";

export interface CredentialContext {
  getNode(): Pick<INode, "credentials">;
  getCredentials(name: string): Promise<ICredentialDataDecryptedObject>;
}

/** Keep credential resolution errors and expression values out of workflow results. */
export async function credentials(context: CredentialContext) {
  try {
    return await context.getCredentials(credentialName);
  } catch {
    if (!context.getNode().credentials?.[credentialName]) throw new Error("Select a Quasit credential.");
    throw new Error("n8n could not read the selected Quasit credential. Check its settings and expressions.");
  }
}
