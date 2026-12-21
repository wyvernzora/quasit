import { filesystemCatalog } from "@quasit/catalog";
import { codes, inMemoryTriggerStore, QuasitError, type RunSummary } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";

import { taskFormats } from "./drivers.js";
import { serverNotifier } from "./failure-notifier.js";
import { healthCheck } from "./health-check.js";
import { logSink } from "./log-sink.js";
import { openEngine, unbounded } from "./open-engine.js";
import { startScheduler } from "./scheduler.js";
import type { Server, ServerHost } from "./server-host.js";
import { stage } from "./stages.js";
import { collectTriggers } from "./triggers.js";
import { workspaceConfig } from "./workspace-config.js";
import { workspaceConnections } from "./workspace-connections.js";

/** Open the host for one workspace: its engine, health check and triggers. */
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
  const engine = await openEngine(host, config, tasks, connections, store);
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
  const log = logSink(host.log ?? (() => 0));
  const notifier = serverNotifier(engine, config.onFailure, log);
  // Reported before any trigger starts.
  for (const { task, runId } of interrupted) notifier.send({ event: "run interrupted", workflow: task, runId });
  const scheduler = startScheduler(engine, triggers, host.triggers ?? inMemoryTriggerStore(), log, notifier);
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
      await notifier.drain();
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
