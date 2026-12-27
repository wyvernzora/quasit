import { type RunSummary, runReader } from "@quasit/core";

import { apiListener } from "./api-listener.js";
import { catalogHolder } from "./catalog-holder.js";
import { serverNotifier } from "./failure-notifier.js";
import { healthCheck } from "./health-check.js";
import { logSink } from "./log-sink.js";
import { checkedCatalog } from "./mount-names.js";
import { notifyInterrupted } from "./notify-interrupted.js";
import { openEngine } from "./open-engine.js";
import { startScheduler } from "./scheduler.js";
import { serverClose } from "./server-close.js";
import { type Running, serverDeployment } from "./server-deployment.js";
import { serverGate } from "./server-gate.js";
import type { Server, ServerHost } from "./server-host.js";
import { measured } from "./server-metrics.js";
import { historyOf } from "./server-stores.js";
import { stage } from "./stages.js";
import { openWorkspace } from "./open-workspace.js";

/**
 * The body limit of `POST /runs` when the settings set no `maxBytes`. It is the API's own and smaller than the
 * engine's default budget, because the API authenticates nobody and parsing a body costs far more than its size.
 */
const defaultMaxBytes = 1048576;

/** Open the host for one workspace: its engine, health check, API and workflows. Its store is checked first. */
export async function openServer(host: ServerHost): Promise<Server> {
  const opened = await openWorkspace(host, historyOf(host));
  const { loaded, recorded, stores, repository, deploy, settings, stored, connections, branch } = opened;
  const log = logSink(host.log ?? (() => 0));
  const server = serverGate(stored.settings.server, log, max => inference.setMaxSessions?.(max));
  const now: Running = { commit: loaded.commit, tasks: loaded.size };
  const catalog = catalogHolder(checkedCatalog(loaded.tasks, connections.names, loaded.commit), host.workspace);
  const { engine, inference, contracts, check } = await openEngine(host, server.settings, catalog, connections, stores);
  /** Close what start-up has opened, before its failure is rethrown. No connection is built before start-up ends. */
  async function release(...listeners: readonly { close(): Promise<void> }[]) {
    await Promise.all([...listeners.map(listener => listener.close()), engine.close().catch(() => undefined)]);
    await stores.close().catch(() => undefined);
  }
  const { metrics, counted } = await stage("The metrics could not be set up", () => measured(engine, inference)).catch(
    async (error: unknown) => {
      await release();
      throw error;
    },
  );
  const notifier = serverNotifier(counted, server.onFailure, log);
  const health = healthCheck(host.healthPort, metrics.registry);
  const reader = runReader(stores.runs, () => true);
  const maxBytes = () => server.settings().limits.maxBytes ?? defaultMaxBytes;
  let closing = false;
  const deploying = { host, repository, now, catalog, connections, log, notifier, stores, closing: () => closing };
  const kept = { loaded, recorded, branch, server, keeper: settings, stored, keyValues: stores.lockedKeyValues };
  const deployment = serverDeployment({ ...deploying, ...kept, check: check.check, scheduler: () => scheduler });
  const { workflows, pull, source, reread } = deployment;
  const own = { reader, notifier, log, maxBytes, contracts, check, settings: { keeper: settings, workflows, reread } };
  const api = apiListener(host.apiPort, { engine: counted, tasks: catalog, ...own }, pull, source);
  // Marked as late as possible, because a report is lost if start-up fails after its run was marked.
  let interrupted: readonly RunSummary[];
  try {
    await stage("The health port could not be opened", () => health.listen());
    await stage("The API port could not be opened", () => api.listen());
    interrupted = await stage("Unfinished runs could not be marked", () => stores.runs.interruptUnfinished());
    // Last, so a start that fails stores no commit.
    await deploy();
  } catch (error) {
    await release(health, api);
    throw error;
  }
  const scheduler = startScheduler(counted, [], stores.triggers, log, notifier, metrics.poll);
  workflows.apply(loaded.snapshot);
  // After the connections are offered, which a failure task may bind.
  notifyInterrupted(notifier, interrupted);
  health.open();
  api.open();
  const shut = serverClose({ health, api, scheduler, gate: deployment, engine, notifier, connections, stores });
  const close = (options: { graceMs: number }) => {
    closing = true;
    return shut(options);
  };
  // Another server may now take the lock and mark this server's runs, so stop at once, without grace.
  const lost = stores.lost.then(() => {
    log({ level: "error", msg: "database lost" });
    void close({ graceMs: 0 }).catch(() => undefined);
  });
  return {
    engine,
    get commit() {
      return now.commit;
    },
    get tasks() {
      return now.tasks;
    },
    get workflows() {
      return workflows.count();
    },
    history: stores.history,
    healthPort: health.port,
    apiPort: api.port,
    lost,
    close,
  };
}
