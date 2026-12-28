import { type RunSummary, runReader } from "@quasit/core";

import { apiListener } from "../api/listener.js";
import { defaultMaxBytes } from "../runs/route.js";
import { catalogHolder } from "../workspace/catalog-holder.js";
import { serverNotifier } from "../runs/failure-notifier.js";
import { checkedCatalog } from "../check/mount-names.js";
import { notifyInterrupted } from "../runs/notify-interrupted.js";
import { openEngine } from "../engine/open.js";
import { startScheduler } from "../triggers/scheduler.js";
import { type Running, serverDeployment } from "../deployment/server.js";
import { serverGate } from "../settings/server-gate.js";
import { openWorkspace } from "../workspace/open.js";

import { healthCheck } from "./health-check.js";
import { logSink } from "./log-sink.js";
import { serverClose } from "./close.js";
import type { Server, ServerHost } from "./host.js";
import { measured } from "./metrics.js";
import { historyOf } from "./stores.js";
import { stage } from "./stages.js";

/** Open the host for one workspace: its engine, health check, API and workflows. Its store is checked first. */
export async function openServer(host: ServerHost): Promise<Server> {
  const opened = await openWorkspace(host, historyOf(host));
  const { loaded, recorded, stores, repository, deploy, settings, stored, connections, branch, secrets } = opened;
  const log = logSink(host.log ?? (() => 0));
  const server = serverGate(stored.settings.server, log, max => inference.setMaxSessions?.(max));
  const now: Running = { commit: loaded.commit, tasks: loaded.size };
  const catalog = catalogHolder(checkedCatalog(loaded.tasks, connections.names, loaded.commit), host.workspace);
  const parts = await openEngine({ host, settings: server.settings, tasks: catalog, connections, stores, log });
  const { engine, inference, contracts, check, tokens } = parts;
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
  const joined = { check: check.check, scheduler: () => scheduler, secrets: secrets.store };
  const deployment = serverDeployment({ ...deploying, ...kept, ...joined });
  const { workflows, pull, source, reread, reconnect } = deployment;
  const routed = { keeper: settings, workflows, reread, reconnect, secrets: secrets.store };
  const own = { reader, notifier, log, maxBytes, contracts, check, settings: routed, tokens: tokens.hours };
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
  const shut = serverClose({ health, api, scheduler, gate: deployment, engine, notifier, connections, stores, tokens });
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
