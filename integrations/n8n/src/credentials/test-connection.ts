import type { ICredentialsDecrypted, INodeCredentialTestResult } from "n8n-workflow";

import { discover } from "../discovery.js";

export async function testConnection(credential: ICredentialsDecrypted): Promise<INodeCredentialTestResult> {
  try {
    const workers = await discover(credential.data, client => client.listWorkers());
    return { status: "OK", message: workers.length ? "Connected to Quasit." : "Connected. No workers are available." };
  } catch (error) {
    return { status: "Error", message: error instanceof Error ? error.message : "Quasit discovery failed." };
  }
}
