import { filesystemCatalog } from "@quasit/catalog";
import { codes, createEngine, type Engine, inMemoryTriggerStore, QuasitError, type RunSummary } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";
import { filesystemRunStore } from "@quasit/history";

import { taskFormats } from "./drivers.js";
import { healthCheck } from "./health-check.js";
import { inferenceOptions } from "./inference-options.js";
import { startScheduler } from "./scheduler.js";
import type { Server, ServerHost } from "./server-host.js";
import { stage } from "./stages.js";
import { collectTriggers } from "./triggers.js";
import { workspaceConfig } from "./workspace-config.js";
import { workspaceConnections } from "./workspace-connections.js";

/** The longest timer Node accepts. The run's deadline ends a TypeScript task well before it. */
const unbounded = 2147483647;

/**
 * Hold one engine over the workspace. Every binding a manifest requests is granted, and every captured
 * field is kept, because a single operator owns the workspace and its history.
 */
export async function openServer(host: ServerHost): Promise<Server> {
  const { workspace } = host;
  const config = await stage("quasit.yaml could not be read", () => workspaceConfig(workspace));
  const tasks = filesystemCatalog(taskFormats, workspace);
  const snapshot = await stage("The tasks could not be read", () => tasks.snapshot());
  const triggers = collectTriggers(snapshot);
  if (config.onFailure !== undefined && !snapshot.has(config.onFailure))
    throw new QuasitError(codes.invalid, `quasit.yaml: No task named ${config.onFailure} at /onFailure`);
  const connections = await stage("connections.yaml could not be read", () =>
    workspaceConnections(workspace, host.env),
  );
  const store = filesystemRunStore(host.state ?? workspace);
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
        store,
        captureConversation: config.captureConversation,
        canRead: () => true,
        capture: () => true,
      },
    });
  } catch (error) {
    await connections.close();
    throw error;
  }
  const health = healthCheck(host.healthPort);
  // Marked as late as possible, because a report is lost if start-up fails after its run was marked.
  let interrupted: readonly RunSummary[];
  try {
    await stage("The health port could not be opened", () => health.listen());
    interrupted = await stage("Unfinished runs could not be marked", () => store.interruptUnfinished());
  } catch (error) {
    await Promise.all([health.close(), engine.close().catch(() => undefined)]);
    await connections.close();
    throw error;
  }
  const scheduler = startScheduler(engine, triggers, host.triggers ?? inMemoryTriggerStore(), host.log ?? (() => 0), {
    task: config.onFailure,
    interrupted,
  });
  const timers = new Set<NodeJS.Timeout>();
  const cancel = () => {
    void engine.close({ cancel: true }).catch(() => undefined);
  };
  let closing: Promise<void> | undefined;
  let drained = false;
  async function shutdown() {
    const ticks = Promise.all([health.close(), scheduler.stop()]);
    try {
      await stage("The engine did not close", () => engine.close());
    } finally {
      // Trigger work can outlast a failed engine close. It ends before the connections close, whatever the engine did.
      await ticks;
      drained = true;
      for (const timer of timers) clearTimeout(timer);
      await stage("The connections did not close", () => connections.close());
    }
  }
  return {
    engine,
    tasks: snapshot.size,
    triggers: triggers.length,
    healthPort: health.port,
    close({ graceMs }) {
      closing ??= shutdown();
      if (drained) return closing;
      if (graceMs > 0) timers.add(setTimeout(cancel, Math.min(graceMs, unbounded)));
      else cancel();
      return closing;
    },
  };
}
