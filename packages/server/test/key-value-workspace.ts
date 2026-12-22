import type { JsonObject } from "@quasit/core";
import type { Server } from "@quasit/server";

/** Bindings of every key-value tool, as `<prefix>get` and so on, each pinned to the namespace given. */
export function keyValueGrants(namespace: string, prefix = "") {
  return ["get", "set", "delete", "list"]
    .map(tool => `  - alias: ${prefix}${tool}\n    target: kv/${tool}\n    with: { namespace: ${namespace} }\n`)
    .join("");
}

function typescript(grants: string) {
  return `description: Key-value test task
driver: typescript
input: { type: object }
output: { type: object }
tools:
${grants}`;
}

const grants = keyValueGrants("notes") + keyValueGrants("other", "other_");

/**
 * `call` calls one tool with the input given and returns `{ output }`, or `{ code }` when the call fails. Its tools are
 * bound to the namespace `notes` and, prefixed `other_`, to `other`. `seed` sets every key it is given to its index.
 * `pages` lists `notes` with the prefix and limit given and follows `next` to the end, returning each page.
 */
export const keyValueFiles = {
  "tasks/call/task.yaml": typescript(grants),
  "tasks/call/task.ts": `export default async ({ tool, input }, { tools }) => {
  try {
    return { output: await tools[tool](input) };
  } catch (error) {
    return { code: error.code };
  }
};
`,
  "tasks/seed/task.yaml": typescript(grants),
  "tasks/seed/task.ts": `export default async ({ keys }, { tools }) => {
  for (const [index, key] of keys.entries()) await tools.set({ key, value: index });
  return {};
};
`,
  "tasks/pages/task.yaml": typescript(grants),
  "tasks/pages/task.ts": `export default async ({ prefix, limit }, { tools }) => {
  const pages = [];
  let after;
  do {
    const page = await tools.list({ prefix, limit, ...(after === undefined ? {} : { after }) });
    pages.push(page);
    after = page.next;
  } while (after !== undefined);
  return { pages };
};
`,
};

/** Call a key-value tool, by its alias, through the `call` task. */
export async function callTool(server: Server, tool: string, input: JsonObject) {
  const { runId, output } = await server.engine.invoke("call", { tool, input });
  return { runId, ...(output as { output?: JsonObject; code?: string }) };
}
