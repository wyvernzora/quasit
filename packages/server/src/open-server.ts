import { filesystemCatalog } from "@quasit/catalog";
import { codes, inMemoryTriggerStore, QuasitError, type RunSummary, runReader } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";

import { apiListener } from "./api-listener.js";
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

/** The engine's default `maxBytes`, which bounds the body of `POST /runs` when `quasit.yaml` sets none. */
const defaultMaxBytes = 1048576;

/** Open the host for one workspace: its engine, health check, API and triggers. */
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
  const log = logSink(host.log ?? (() => 0));
  const notifier = serverNotifier(engine, config.onFailure, log);
  const health = healthCheck(host.healthPort);
  const reader = runReader(store, () => true);
  const maxBytes = config.limits.maxBytes ?? defaultMaxBytes;
  const api = apiListener(host.apiPort, { engine, tasks, reader, notifier, log, maxBytes });
  // Marked as late as possible, because a report is lost if start-up fails after its run was marked.
  let interrupted: readonly RunSummary[];
  try {
    await stage("The health port could not be opened", () => health.listen());
    await stage("The API port could not be opened", () => api.listen());
    interrupted = await stage("Unfinished runs could not be marked", () => store.interruptUnfinished());
  } catch (error) {
    await Promise.all([health.close(), api.close(), engine.close().catch(() => undefined)]);
    await connections.close();
    throw error;
  }
  // Reported before any trigger starts.
  for (const { task, runId } of interrupted) notifier.send({ event: "run interrupted", workflow: task, runId });
  const scheduler = startScheduler(engine, triggers, host.triggers ?? inMemoryTriggerStore(), log, notifier);
  api.open();
  const timers = new Set<NodeJS.Timeout>();
  const cancel = () => {
    void engine.close({ cancel: true }).catch(() => undefined);
  };
  let closing: Promise<void> | undefined;
  let drained = false;
  async function shutdown() {
    // Both listeners close before admission stops, so a request is refused rather than answered `closed`.
    const ticks = Promise.all([health.close(), api.close(), scheduler.stop()]);
    try {
      await stage("The engine did not close", () => engine.close());
    } finally {
      // Trigger work can outlast a failed engine close. It ends before the connections close, whatever the engine did.
      await ticks;
      await Promise.all([api.drain(), notifier.drain()]);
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
    apiPort: api.port,
    close({ graceMs }) {
      closing ??= shutdown();
      if (drained) return closing;
      if (graceMs > 0) timers.add(setTimeout(cancel, Math.min(graceMs, unbounded)));
      else cancel();
      return closing;
    },
  };
}
