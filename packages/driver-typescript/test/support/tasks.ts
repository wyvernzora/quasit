import type { TaskManifest, TaskRevision } from "@quasit/core";

export const lookup = { alias: "read", target: "store/get" };
export const schema = {
  type: "object",
  properties: { id: { type: "integer" } },
  required: ["id"],
  additionalProperties: false,
};
export const contract = { name: lookup.target, description: "Read an item", input: schema, output: schema };

export function task(name: string, source: string, options: Partial<TaskManifest> = {}): TaskRevision {
  const object = { type: "object" };
  return {
    revision: "v1",
    manifest: { name, driver: "typescript", description: name, input: object, output: object, ...options },
    artifact: { version: 1, payload: { source } },
  };
}
