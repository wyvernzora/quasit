import { randomUUID } from "node:crypto";

import { taskName, trigger } from "@quasit/catalog";
import { fields } from "@quasit/connections";
import type { Json, JsonObject } from "@quasit/core";

import { isObject } from "../../request/test-plan.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A name that reads the same in a list and in a log line: no control character and no white space at either end. */
function validName(value: Json | undefined): value is string {
  if (typeof value !== "string" || value.trim() !== value || /\p{Cc}/u.test(value)) {
    return false;
  }
  const length = Array.from(value).length;
  return length >= 1 && length <= 100;
}

/** A folder for people to file the workflow under: one to eight names joined by `/`, each one a workflow could have. */
function validFolder(value: Json | undefined): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const segments = value.split("/");
  return segments.length <= 8 && segments.every(validName);
}

/**
 * The workflows of a settings document, at the JSON Pointer `path`, each kept as sent and given a new ID when it has
 * none. The task's name and the trigger are checked by shape alone: whether the task exists or the trigger fits its
 * source is not asked here.
 */
export function settingsWorkflows(value: Json | undefined, path: string): JsonObject[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error("Expected an array at " + path);
  }
  const ids = new Set<string>();
  const names = new Set<string>();
  return value.map((item, index) => {
    const at = path + "/" + String(index);
    const data = fields(item, at, ["id", "name", "folder", "task", "trigger", "input", "enabled"]);
    const id = data.id === undefined ? randomUUID() : data.id;
    if (typeof id !== "string" || !uuid.test(id)) {
      throw new Error("Expected a lower-case UUID at " + at + "/id");
    }
    if (ids.has(id)) {
      throw new Error("Duplicate workflow ID at " + at + "/id");
    }
    ids.add(id);
    const { name } = data;
    // A lone surrogate survives JSON but no store of text, so a run of the workflow could not be recorded.
    if (typeof name === "string" && !name.isWellFormed()) {
      throw new Error("Expected well-formed Unicode text at " + at + "/name");
    }
    if (!validName(name)) {
      throw new Error(
        "Expected 1 to 100 characters, no control character and no white space at either end, at " + at + "/name",
      );
    }
    if (names.has(name)) {
      throw new Error("Duplicate workflow name at " + at + "/name");
    }
    names.add(name);
    const { folder } = data;
    if (typeof folder === "string" && !folder.isWellFormed()) {
      throw new Error("Expected well-formed Unicode text at " + at + "/folder");
    }
    if (folder !== undefined && !validFolder(folder)) {
      throw new Error("Expected 1 to 8 parts joined by /, each a valid workflow name, at " + at + "/folder");
    }
    taskName(data.task, at + "/task");
    trigger(data.trigger ?? null, at + "/trigger");
    if (data.input !== undefined && !isObject(data.input)) {
      throw new Error("Expected an object at " + at + "/input");
    }
    if (typeof data.enabled !== "boolean") {
      throw new Error("Expected a boolean at " + at + "/enabled");
    }
    return { id, ...data };
  });
}
