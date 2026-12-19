import type { ICredentialDataDecryptedObject } from "n8n-workflow";

export const data = { host: "127.0.0.1", port: 7421, token: "private-bearer", tls: false };

export function credential(fields: ICredentialDataDecryptedObject) {
  return { id: "test", name: "Test", type: "quasitApi", data: fields };
}

export function editor(fields: ICredentialDataDecryptedObject, parameters: Record<string, string> = {}) {
  return {
    getNode() {
      return { credentials: { quasitApi: { id: "test", name: "Test" } } };
    },
    getCredentials(name: string) {
      if (name !== "quasitApi") throw new Error("Unexpected credential");
      return Promise.resolve(fields);
    },
    getCurrentNodeParameter(name: string) {
      return parameters[name];
    },
  };
}
