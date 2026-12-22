import type { Connections } from "@quasit/connections";
import { createEngine, type Engine, type TaskCatalog } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { inferenceOptions } from "./inference-options.js";
import { keyValueTools } from "./key-value-tools.js";
import { leaseTools } from "./lease-tools.js";
import type { ServerHost } from "./server-host.js";
import type { ServerStores } from "./server-stores.js";
import { stage } from "./stages.js";
import { toolPolicy } from "./tool-policy.js";
import type { WorkspaceConfig } from "./workspace-config.js";

/** The longest timer Node accepts. The run's deadline ends a TypeScript task well before it. */
export const unbounded = 2147483647;

/**
 * Open the inference driver and hold one engine over the workspace. Every binding a manifest requests is granted, unless
 * it binds a key-value tool without pinning its namespace, and every captured field is kept, because a single operator
 * owns the workspace and its history. If the driver cannot be opened, the connections and then the stores are closed
 * before the failure is rethrown. The driver is returned too, so the server can read its `stats()`.
 */
export async function openEngine(
  host: ServerHost,
  config: WorkspaceConfig,
  tasks: TaskCatalog,
  connections: Connections,
  stores: ServerStores,
): Promise<{ engine: Engine; inference: Awaited<ReturnType<ServerHost["inference"]>> }> {
  try {
    const inference = await stage("The inference driver could not be opened", () =>
      host.inference(inferenceOptions(config)),
    );
    const engine = createEngine({
      tasks,
      drivers: { typescript: createTypeScriptDriver({ timeoutMs: unbounded }), inference },
      tools: [...leaseTools(stores.leases), ...keyValueTools(stores.keyValues)],
      sources: connections.sources,
      policy: toolPolicy,
      limits: config.limits,
      history: {
        store: stores.runs,
        captureConversation: config.captureConversation,
        canRead: () => true,
        capture: () => true,
      },
    });
    return { engine, inference };
  } catch (error) {
    await connections.close();
    await stores.close().catch(() => undefined);
    throw error;
  }
}
