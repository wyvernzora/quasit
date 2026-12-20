import { filesystemCatalog } from "@quasit/catalog";
import { createEngine, type TaskDriver } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { taskFormats } from "./drivers.js";
import { taskModels } from "./task-models.js";
import { workspaceConnections } from "./workspace-connections.js";

/** The longest timer Node accepts. The run's deadline ends a TypeScript task well before it. */
const unbounded = 2147483647;

export interface WorkspaceHost {
  readonly workspace: string;
  /** Secrets for `connections.yaml` are read from here. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Opens the inference runtime for the models that the run's tasks name. The engine closes it. */
  readonly inference: (models: readonly string[]) => Promise<TaskDriver>;
}

/**
 * Build an engine over the workspace for one root task. Every binding a manifest requests is granted,
 * and every captured field is kept, because a single operator owns the workspace and its history.
 */
export async function workspaceEngine(host: WorkspaceHost, task: string, { captureConversation = false } = {}) {
  const { workspace } = host;
  const tasks = filesystemCatalog(taskFormats, workspace);
  const snapshot = await tasks.snapshot();
  if (snapshot.get(task)?.manifest.name !== task) throw new Error("Unknown task: " + task);
  const connections = await workspaceConnections(workspace, host.env);
  try {
    const models = taskModels(snapshot, task);
    const inference = models.length ? { inference: await host.inference(models) } : {};
    const engine = createEngine({
      tasks,
      drivers: { typescript: createTypeScriptDriver({ timeoutMs: unbounded }), ...inference },
      sources: connections.sources,
      policy: () => true,
      history: {
        store: filesystemRunStore(workspace),
        captureConversation,
        canRead: () => true,
        capture: () => true,
      },
    });
    return {
      engine,
      async close() {
        try {
          await engine.close();
        } finally {
          await connections.close();
        }
      },
    };
  } catch (error) {
    await connections.close();
    throw error;
  }
}
