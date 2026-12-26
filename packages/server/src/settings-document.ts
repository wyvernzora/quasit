import { taskName } from "@quasit/catalog";
import { codes, type Json, type JsonObject, QuasitError } from "@quasit/core";

import { json } from "./parse-yaml.js";
import { settingsConnections } from "./settings-connections.js";
import { settingsWorkflows } from "./settings-workflows.js";
import { isObject } from "./test-plan-request.js";
import { serverSettings } from "./settings-server.js";

/** What a deployment runs and reaches, which the server keeps in place of workspace files. */
export interface Settings extends JsonObject {
  workflows: JsonObject[];
  connections: JsonObject;
  server: JsonObject;
}

export const emptySettings = (): Settings => ({ workflows: [], connections: {}, server: {} });

const keys = ["workflows", "connections", "server"];

/**
 * Check a settings document at the JSON Pointer `base` by shape alone: no task is looked up, no connection opened and
 * no environment read. Resolves with the document as it is kept, every key present and every workflow with an ID.
 * Refuses as `invalid` with a message that names a path and the rule broken, and quotes no value, because a secret
 * pasted where a name belongs must not reach an answer or a log line.
 */
export async function settingsDocument(value: Json | undefined, base: string): Promise<Settings> {
  try {
    if (!isObject(value)) throw new Error("Expected an object at " + (base || "/"));
    // A number out of JSON's range parses as Infinity, which would be stored as null.
    if (!json(value)) throw new Error("Expected only finite numbers in " + (base || "/"));
    const unknown = Object.keys(value).find(key => !keys.includes(key));
    // Named by the object that holds it: a key the format does not define may be anything, a pasted secret included.
    if (unknown !== undefined) throw new Error("Unknown field in " + (base || "/"));
    const workflows = settingsWorkflows(value.workflows, base + "/workflows");
    // A key that is sent is checked as sent, so `null` is refused rather than read as absent.
    const given = (key: string) => (Object.hasOwn(value, key) ? value[key] : {}) as Json;
    const connections = await settingsConnections(given("connections"), base + "/connections");
    const server = given("server");
    if (!isObject(server)) throw new Error("Expected an object at " + base + "/server");
    serverSettings(server, base + "/server");
    // Shape alone, so whether the task exists is not asked, but its name must be one.
    if (server.onFailure !== undefined) taskName(server.onFailure, base + "/server/onFailure");
    return { workflows, connections, server };
  } catch (error) {
    throw new QuasitError(codes.invalid, (error as Error).message, { cause: error });
  }
}
