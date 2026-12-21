import type { Server } from "@quasit/server";

import { fakeTask } from "./trigger-workspace.js";

/** The failure task `ops/notify`, run by the fake driver as model `notify`, and the `quasit.yaml` that names it. */
export function notifying(
  files: Record<string, string>,
  onFailure = "ops/notify",
  input = "{ type: object }",
): Record<string, string> {
  return {
    ...files,
    "tasks/ops/notify/task.yaml": fakeTask("notify", { input }),
    "tasks/ops/notify/task.md": "Notify.\n",
    "quasit.yaml": `onFailure: ${onFailure}\n`,
  };
}

/** Every recorded run of the task, read back from the run store, with its status and the input it was started with. */
export async function recorded(server: Server, task: string) {
  const runs: { runId: string; status: string; input: unknown }[] = [];
  for await (const summary of server.engine.runs.list()) {
    if (summary.task !== task) continue;
    const trace = await server.engine.runs.read(summary.runId);
    const first = trace?.events[0];
    const input = first?.type === "started" ? first.input?.value : undefined;
    runs.push({ runId: summary.runId, status: summary.status, input });
  }
  return runs;
}

export const notices = async (server: Server) => (await recorded(server, "ops/notify")).map(run => run.input);
