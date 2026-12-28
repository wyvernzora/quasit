import type { JsonObject, RunEvent } from "@quasit/core";
import type { Server } from "@quasit/server";

import { fakeTask, itemsOutput, settingsFile, workflowSettings } from "../../support/trigger-workspace.js";

const grants = `tools:
  - alias: claim
    target: lease/claim
  - alias: release
    target: lease/release
`;

function typescript(input: string, output: string, extra = "") {
  return `description: Lease test task\ndriver: typescript\ninput: ${input}\noutput: ${output}\n${grants}${extra}`;
}

/**
 * `call` calls one of the two tools with the input given and returns `{ output }`, or `{ code }` when the call fails.
 * `claim-items` builds one entry per item, keyed by its ID, and claims them.
 */
export const leaseFiles = {
  "tasks/call/task.yaml": typescript("{ type: object }", "{ type: object }"),
  "tasks/call/task.ts": `export default async ({ tool, input }, { tools }) => {
  try {
    return { output: await tools[tool](input) };
  } catch (error) {
    return { code: error.code };
  }
};
`,
  "tasks/claim-items/task.yaml": typescript("{ type: object }", "{ type: object }"),
  "tasks/claim-items/task.ts": `export default ({ items, ttlSeconds, limit }, { tools }) => {
  const entries = items.map(item => ({ key: "item:" + String(item.id), value: item }));
  return tools.claim({ entries, ttlSeconds, ...(limit === undefined ? {} : { limit }) });
};
`,
};

/**
 * On the fake driver, whose handlers are named after the tasks: a source granted both tools, a workflow it triggers
 * every minute with overlap, and a task `free` granted both tools, to release with.
 */
export const pollFiles = {
  "tasks/source/task.yaml": fakeTask("source", { output: itemsOutput, extra: grants }),
  "tasks/source/task.md": "Poll.\n",
  "tasks/flow/task.yaml": fakeTask("flow", {
    input: "{ type: object, properties: { items: { type: array } }, required: [items] }",
  }),
  [settingsFile]: workflowSettings({ flow: "[{ source: source, every: 60, overlap: true }]" }),
  "tasks/flow/task.md": "Handle.\n",
  "tasks/free/task.yaml": fakeTask("free", { extra: grants }),
  "tasks/free/task.md": "Release.\n",
};

/** Call a lease tool through the `call` task. */
export async function callTool(server: Server, tool: "claim" | "release", input: JsonObject) {
  const { runId, output } = await server.engine.invoke("call", { tool, input });
  return { runId, ...(output as { output?: JsonObject; code?: string }) };
}

/** The start and the end of the first invocation of the named target in a run. */
export async function invocation(
  server: Server,
  runId: string,
  name: string,
): Promise<{ started: RunEvent | undefined; finished: RunEvent | undefined }> {
  const events: readonly RunEvent[] = (await server.engine.runs.read(runId))?.events ?? [];
  type Started = Extract<RunEvent, { type: "started" }>;
  const started = events.find((event): event is Started => event.type === "started" && event.name === name);
  const finished = events.find(event => event.type === "finished" && event.invocationId === started?.invocationId);
  return { started, finished };
}
