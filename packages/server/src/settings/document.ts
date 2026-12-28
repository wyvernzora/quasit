import { taskName } from "@quasit/catalog";
import { codes, type Json, type JsonObject, QuasitError } from "@quasit/core";

import { isObject } from "../request/test-plan.js";

import { json } from "./parse-yaml.js";
import { settingsConnections } from "./sections/connections.js";
import { settingsWorkflows } from "./sections/workflows.js";
import { serverSettings } from "./sections/server.js";

/** What a deployment runs and reaches, which the server keeps in place of workspace files. */
export interface Settings extends JsonObject {
  workflows: JsonObject[];
  connections: JsonObject;
  server: JsonObject;
}

export const emptySettings = (): Settings => ({ workflows: [], connections: {}, server: {} });

const keys = ["workflows", "connections", "server"];

/** The levels of objects and arrays a document may nest, itself the first. Deeper ones cannot be compared safely. */
const maxDepth = 32;

/** Whether `value` nests objects and arrays more than `levels` deep, without walking further than that. */
const deeper = (value: Json, levels: number): boolean =>
  value !== null &&
  typeof value === "object" &&
  (!levels || Object.values(value).some(item => deeper(item, levels - 1)));

/** Refuse a document that is not an object, nests too deep, holds a number out of range or an unknown key. */
function checkDocument(value: Json | undefined, base: string): asserts value is JsonObject {
  if (!isObject(value)) {
    throw new Error("Expected an object at " + (base || "/"));
  }
  // Before anything walks the document without a bound, as a comparison with the stored one does.
  if (deeper(value, maxDepth)) {
    throw new Error(`Expected at most ${String(maxDepth)} levels of nesting in ${base || "/"}`);
  }
  // A number out of JSON's range parses as Infinity, which would be stored as null.
  if (!json(value)) {
    throw new Error("Expected only finite numbers in " + (base || "/"));
  }
  const unknown = Object.keys(value).find(key => !keys.includes(key));
  // Named by the object that holds it: a key the format does not define may be anything, a pasted secret included.
  if (unknown !== undefined) {
    throw new Error("Unknown field in " + (base || "/"));
  }
}

function checkServer(server: Json, base: string): asserts server is JsonObject {
  if (!isObject(server)) {
    throw new Error("Expected an object at " + base + "/server");
  }
  serverSettings(server, base + "/server");
  // Shape alone, so whether the task exists is not asked, but its name must be one.
  if (server.onFailure !== undefined) {
    taskName(server.onFailure, base + "/server/onFailure");
  }
}

/**
 * Check a settings document at the JSON Pointer `base` by shape alone: no task is looked up, no connection opened and
 * no environment read. Resolves with the document as it is kept, every key present and every workflow with an ID.
 * Refuses as `invalid` with a message that names a path and the rule broken, and quotes no value, because a secret
 * pasted where a name belongs must not reach an answer or a log line.
 */
export async function settingsDocument(value: Json | undefined, base: string): Promise<Settings> {
  try {
    checkDocument(value, base);
    const workflows = settingsWorkflows(value.workflows, base + "/workflows");
    // A key that is sent is checked as sent, so `null` is refused rather than read as absent.
    const given = (key: string) => (Object.hasOwn(value, key) ? value[key] : {}) as Json;
    const connections = await settingsConnections(given("connections"), base + "/connections");
    const server = given("server");
    checkServer(server, base);
    return { workflows, connections, server };
  } catch (error) {
    throw new QuasitError(codes.invalid, (error as Error).message, { cause: error });
  }
}
