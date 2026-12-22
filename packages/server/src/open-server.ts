import { filesystemCatalog } from "@quasit/catalog";
import { codes, QuasitError, type RunSummary, runReader } from "@quasit/core";

import { apiListener } from "./api-listener.js";
import { taskFormats } from "./drivers.js";
import { serverNotifier } from "./failure-notifier.js";
import { healthCheck } from "./health-check.js";
import { logSink } from "./log-sink.js";
import { checkedCatalog, checkMounts } from "./mount-names.js";
import { openEngine } from "./open-engine.js";
import { startScheduler } from "./scheduler.js";
import { serverClose } from "./server-close.js";
import type { Server, ServerHost } from "./server-host.js";
import { measured } from "./server-metrics.js";
import { historyOf, openStores } from "./server-stores.js";
import { stage } from "./stages.js";
import { collectTriggers } from "./triggers.js";
import { workspaceConfig } from "./workspace-config.js";
import { workspaceConnections } from "./workspace-connections.js";

/** The engine's default `maxBytes`, which bounds the body of `POST /runs` when `quasit.yaml` sets none. */
const defaultMaxBytes = 1048576;

/** Open the host for one workspace: its engine, health check, API and triggers. Its store is checked first. */
export async function openServer(host: ServerHost): Promise<Server> {
  const choice = historyOf(host);
  const { workspace } = host;
  const config = await stage("quasit.yaml could not be read", () => workspaceConfig(workspace));
  const tasks = filesystemCatalog(taskFormats, workspace);
  const { tasks: snapshot, mounts } = await stage("The tasks could not be read", () => tasks.snapshot());
  const triggers = collectTriggers(snapshot);
  if (config.onFailure !== undefined && !snapshot.has(config.onFailure))
    throw new QuasitError(codes.invalid, `quasit.yaml: No task named ${config.onFailure} at /onFailure`);
  const connections = await stage("connections.yaml could not be read", () =>
    workspaceConnections(workspace, host.env),
  );
  await checkMounts(mounts, connections);
  const checked = checkedCatalog(tasks, connections);
  const stores = await openStores(choice, host.triggers).catch(async (error: unknown) => {
    await connections.close();
    throw error;
  });
  const { engine, inference } = await openEngine(host, config, checked, connections, stores);
  /** Close what start-up has opened, before its failure is rethrown. */
  async function release(...listeners: readonly { close(): Promise<void> }[]) {
    await Promise.all([...listeners.map(listener => listener.close()), engine.close().catch(() => undefined)]);
    await connections.close();
    await stores.close().catch(() => undefined);
  }
  const { metrics, counted } = await stage("The metrics could not be set up", () => measured(engine, inference)).catch(
    async (error: unknown) => {
      await release();
      throw error;
    },
  );
  const log = logSink(host.log ?? (() => 0));
  const notifier = serverNotifier(counted, config.onFailure, log);
  const health = healthCheck(host.healthPort, metrics.registry);
  const reader = runReader(stores.runs, () => true);
  const maxBytes = config.limits.maxBytes ?? defaultMaxBytes;
  const api = apiListener(host.apiPort, { engine: counted, tasks: checked, reader, notifier, log, maxBytes });
  // Marked as late as possible, because a report is lost if start-up fails after its run was marked.
  let interrupted: readonly RunSummary[];
  try {
    await stage("The health port could not be opened", () => health.listen());
    await stage("The API port could not be opened", () => api.listen());
    interrupted = await stage("Unfinished runs could not be marked", () => stores.runs.interruptUnfinished());
  } catch (error) {
    await release(health, api);
    throw error;
  }
  // Reported before any trigger starts.
  for (const { task, runId } of interrupted) notifier.send({ event: "run interrupted", workflow: task, runId });
  const scheduler = startScheduler(counted, triggers, stores.triggers, log, notifier, metrics.poll);
  health.open();
  api.open();
  const close = serverClose({ health, api, scheduler, engine, notifier, connections, stores });
  // Another server may now take the lock and mark this server's runs, so stop at once, without grace.
  const lost = stores.lost.then(() => {
    log({ level: "error", msg: "database lost" });
    void close({ graceMs: 0 }).catch(() => undefined);
  });
  return {
    engine,
    tasks: snapshot.size,
    triggers: triggers.length,
    history: stores.history,
    healthPort: health.port,
    apiPort: api.port,
    lost,
    close,
  };
}
