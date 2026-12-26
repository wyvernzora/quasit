import { type RunSummary, runReader } from "@quasit/core";

import { apiListener } from "./api-listener.js";
import { catalogHolder } from "./catalog-holder.js";
import { serverNotifier } from "./failure-notifier.js";
import { healthCheck } from "./health-check.js";
import { logSink } from "./log-sink.js";
import { checkedCatalog } from "./mount-names.js";
import { openEngine } from "./open-engine.js";
import { startScheduler } from "./scheduler.js";
import { serverClose } from "./server-close.js";
import { type Running, serverDeployment } from "./server-deployment.js";
import type { Server, ServerHost } from "./server-host.js";
import { measured } from "./server-metrics.js";
import { historyOf } from "./server-stores.js";
import { stage } from "./stages.js";
import { openWorkspace } from "./open-workspace.js";

/**
 * The body limit of `POST /runs` when `quasit.yaml` sets no `maxBytes`. It is the API's own and smaller than the
 * engine's default budget, because the API authenticates nobody and parsing a body costs far more than its size.
 */
const defaultMaxBytes = 1048576;

/** Open the host for one workspace: its engine, health check, API and triggers. Its store is checked first. */
export async function openServer(host: ServerHost): Promise<Server> {
  const choice = historyOf(host);
  const { loaded, stores, repository, deploy, settings } = await openWorkspace(host, choice);
  const { config, connections } = loaded;
  const now: Running = { commit: loaded.commit, tasks: loaded.size, triggers: loaded.triggers.length };
  const catalog = catalogHolder(checkedCatalog(loaded.tasks, connections, loaded.commit), host.workspace);
  const { engine, inference, contracts, check } = await openEngine(host, config, catalog, connections, stores);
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
  let closing = false;
  const keyValues = stores.lockedKeyValues;
  const deploying = { host, repository, now, catalog, connections, keyValues, log, notifier, closing: () => closing };
  // Read only by a pull, which the API answers once the scheduler has started.
  const deployment = serverDeployment({ ...deploying, scheduler: () => scheduler });
  const routes = { engine: counted, tasks: catalog, reader, notifier, log, maxBytes, contracts, check, settings };
  const api = apiListener(host.apiPort, routes, deployment.pull, repository);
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
  // Reported before any trigger starts. A test run is marked and never reported, as a failed one is not.
  for (const { task, runId, test } of interrupted)
    if (!test) notifier.send({ event: "run interrupted", workflow: task, runId });
  const scheduler = startScheduler(counted, loaded.triggers, stores.triggers, log, notifier, metrics.poll);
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
    get triggers() {
      return now.triggers;
    },
    history: stores.history,
    healthPort: health.port,
    apiPort: api.port,
    lost,
    restart: deployment.restart,
    close,
  };
}
