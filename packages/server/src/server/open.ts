import { type RunSummary, runReader } from "@quasit/core";

import { apiListener } from "../api/listener.js";
import { defaultMaxBytes } from "../runs/route.js";
import { catalogHolder } from "../workspace/catalog-holder.js";
import { type Notifier, serverNotifier } from "../runs/failure-notifier.js";
import { checkedCatalog } from "../check/mount-names.js";
import { notifyInterrupted } from "../runs/notify-interrupted.js";
import { openEngine } from "../engine/open.js";
import { startScheduler } from "../triggers/scheduler.js";
import { type Running, serverDeployment } from "../deployment/server.js";
import { serverGate, type ServerGate } from "../settings/server-gate.js";
import { openWorkspace } from "../workspace/open.js";

import { healthCheck } from "./health-check.js";
import { logSink } from "./log-sink.js";
import { closeWhenLost, closingFlag } from "./close.js";
import type { Server, ServerHost } from "./host.js";
import { serverView } from "./view.js";
import { metricsOrRelease } from "./metrics.js";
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
  const release = (...listeners: readonly Closable[]) => releaseStartup({ engine, stores }, listeners);
  const { metrics, counted } = await metricsOrRelease(engine, inference, release);
  const notifier = serverNotifier(counted, server.onFailure, log);
  const health = healthCheck(host.healthPort, metrics.registry);
  const { reader, maxBytes } = runRouteParts(stores.runs, server);
  const { closing, closeOver } = closingFlag();
  const deploying = { host, repository, now, catalog, connections, log, notifier, stores, closing };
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
  const scheduler = startScheduler({ engine: counted, store: stores.triggers, log, notifier, poll: metrics.poll }, []);
  workflows.apply(loaded.snapshot);
  startServing({ notifier, interrupted }, [health, api]);
  const close = closeOver({ health, api, scheduler, gate: deployment, engine, notifier, connections, stores, tokens });
  const lost = closeWhenLost(stores.lost, log, close);
  return serverView({ engine, now, workflows, history: stores.history, health, api, lost, close });
}

interface Closable {
  close(): Promise<void>;
}

/** Close what start-up has opened, before its failure is rethrown. No connection is built before start-up ends. */
async function releaseStartup(opened: { engine: Closable; stores: Closable }, listeners: readonly Closable[]) {
  await Promise.all([...listeners.map(listener => listener.close()), opened.engine.close().catch(() => undefined)]);
  await opened.stores.close().catch(() => undefined);
}

/** What the run routes read: the runs, and the largest body a run takes under the settings at each request. */
function runRouteParts(runs: Parameters<typeof runReader>[0], server: ServerGate) {
  const reader = runReader(runs, () => true);
  const maxBytes = () => server.settings().limits.maxBytes ?? defaultMaxBytes;
  return { reader, maxBytes };
}

/** Notify the runs start-up interrupted, then open the listeners to requests. */
function startServing(
  { notifier, interrupted }: { notifier: Notifier; interrupted: readonly RunSummary[] },
  listeners: readonly { open(): void }[],
) {
  // After the connections are offered, which a failure task may bind.
  notifyInterrupted(notifier, interrupted);
  for (const listener of listeners) {
    listener.open();
  }
}
