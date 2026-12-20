import { filesystemCatalog } from "@quasit/catalog";
import { createEngine, type Engine, type TaskDriver } from "@quasit/core";
import type { InferenceDriverOptions } from "@quasit/driver-inference";
import { createTypeScriptDriver } from "@quasit/driver-typescript";
import { filesystemRunStore } from "@quasit/history";

import { taskFormats } from "./drivers.js";
import { inferenceOptions } from "./inference-options.js";
import { stage } from "./stages.js";
import { workspaceConfig } from "./workspace-config.js";
import { workspaceConnections } from "./workspace-connections.js";

/** The longest timer Node accepts. The run's deadline ends a TypeScript task well before it. */
const unbounded = 2147483647;

export interface ServerHost {
  readonly workspace: string;
  /** Secrets for `connections.yaml` are read from here. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Opens the inference driver once, for every model a task may name, with the options derived from `quasit.yaml`.
   * The engine closes it.
   */
  readonly inference: (options: InferenceDriverOptions) => Promise<TaskDriver>;
}

export interface Server {
  readonly engine: Engine;
  /** The number of tasks the workspace held at start-up. Tasks are read again for every run. */
  readonly tasks: number;
  /**
   * Stop admission at once, give admitted runs `graceMs` to finish, cancel the rest, wait for them,
   * then close the connections. Every call returns the same promise. A later call can only shorten the grace.
   */
  close(options: { graceMs: number }): Promise<void>;
}

/**
 * Hold one engine over the workspace. Every binding a manifest requests is granted, and every captured
 * field is kept, because a single operator owns the workspace and its history.
 */
export async function openServer(host: ServerHost): Promise<Server> {
  const { workspace } = host;
  const config = await stage("quasit.yaml could not be read", () => workspaceConfig(workspace));
  const tasks = filesystemCatalog(taskFormats, workspace);
  const snapshot = await stage("The tasks could not be read", () => tasks.snapshot());
  const connections = await stage("connections.yaml could not be read", () =>
    workspaceConnections(workspace, host.env),
  );
  let engine: Engine;
  try {
    const inference = await stage("The inference driver could not be opened", () =>
      host.inference(inferenceOptions(config)),
    );
    engine = createEngine({
      tasks,
      drivers: { typescript: createTypeScriptDriver({ timeoutMs: unbounded }), inference },
      sources: connections.sources,
      policy: () => true,
      limits: config.limits,
      history: {
        store: filesystemRunStore(workspace),
        captureConversation: config.captureConversation,
        canRead: () => true,
        capture: () => true,
      },
    });
  } catch (error) {
    await connections.close();
    throw error;
  }
  const timers = new Set<NodeJS.Timeout>();
  const cancel = () => {
    void engine.close({ cancel: true }).catch(() => undefined);
  };
  let closing: Promise<void> | undefined;
  let drained = false;
  async function shutdown() {
    try {
      await stage("The engine did not close", () => engine.close());
    } finally {
      drained = true;
      for (const timer of timers) clearTimeout(timer);
      await stage("The connections did not close", () => connections.close());
    }
  }
  return {
    engine,
    tasks: snapshot.size,
    close({ graceMs }) {
      closing ??= shutdown();
      if (drained) return closing;
      if (graceMs > 0) timers.add(setTimeout(cancel, Math.min(graceMs, unbounded)));
      else cancel();
      return closing;
    },
  };
}
