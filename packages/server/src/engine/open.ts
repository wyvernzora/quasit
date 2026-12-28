import type { OverlayCatalog } from "@quasit/catalog";
import type { Engine } from "@quasit/core";
import { checkLimits, type CheckLimits, createTypeScriptDriver } from "@quasit/driver-typescript";

import type { CheckRoute } from "../check/route.js";
import { workspaceRoots } from "../check/diagnostics.js";
import type { ConnectionHolder } from "../connections/holder.js";
import { contractLister } from "../contracts/list.js";
import type { ServerHost } from "../server/host.js";
import type { ServerStores } from "../server/stores.js";
import { stage } from "../server/stages.js";
import type { LogEntry } from "../triggers/run.js";
import type { ServerSettings } from "../settings/sections/server.js";
import { type WorkspaceCheck, workspaceChecker } from "../check/workspace.js";

import { connectedEngine } from "./connected.js";
import { settledEngine } from "./settled.js";
import { inferenceOptions } from "./inference-options.js";
import { keyValueTools } from "./tools/key-value.js";
import { leaseTools } from "./tools/lease.js";
import { testRunEngine } from "./tools/test-run.js";
import { countedRuns } from "./token-counter.js";
import { type TokensKeeper, tokensKeeper } from "./token-counts.js";
import { toolPolicy } from "./tools/policy.js";

/** The longest timer Node accepts. The run's deadline ends a TypeScript task well before it. */
export const unbounded = 2147483647;

export interface EngineHost {
  readonly host: ServerHost;
  readonly settings: () => ServerSettings;
  readonly tasks: OverlayCatalog;
  readonly connections: ConnectionHolder;
  readonly stores: ServerStores;
  readonly log: (entry: LogEntry) => void;
}

export interface OpenedEngine {
  engine: Engine;
  inference: Awaited<ReturnType<ServerHost["inference"]>>;
  contracts: ReturnType<typeof contractLister>;
  check: CheckRoute;
  tokens: Pick<TokensKeeper, "hours"> & { drain(): Promise<void> };
}

/**
 * Open the inference driver and hold one engine over the workspace. Every binding a manifest requests is granted,
 * unless it binds a key-value tool without pinning its namespace, and every captured field is kept, because a single
 * operator owns the workspace and its history. Each run takes its limits and conversation capture from the `settings`
 * applied when it starts, and the driver is opened with the cap on sessions they hold then. If the driver cannot be
 * opened, the connections and then the stores are closed before the failure is rethrown. The driver is returned too, so
 * the server can read its `stats()`, and so are the lister of `GET /contracts` and the check of `POST /check`, over the
 * same catalog, drivers and tools as the engine. Each run, check and listing holds the connections it started with
 * until it ends. Each test run, however it is started, gets lease and key-value tools of its own. The engine records
 * through a run store that counts the model tokens of its calls, logging to `log` a count that fails, and `tokens`
 * reads the counts and drains those under way.
 */
export async function openEngine(opening: EngineHost): Promise<OpenedEngine> {
  const { host, settings, tasks, connections, stores, log } = opening;
  try {
    const inference = await stage("The inference driver could not be opened", () =>
      host.inference(inferenceOptions(settings().maxSessions)),
    );
    const tools = [...leaseTools(stores.leases), ...keyValueTools(stores.keyValues)];
    const drivers = { typescript: createTypeScriptDriver({ timeoutMs: unbounded }), inference };
    const keeper = tokensKeeper(stores.lockedKeyValues);
    const counting = countedRuns(stores.runs, keeper, log);
    const engine = settledEngine({ tasks, drivers, tools }, settings, counting.store);
    const roots = await workspaceRoots(host.workspace);
    const checking = {
      catalog: tasks,
      drivers,
      tools,
      connections: connections.acquire,
      policy: toolPolicy,
      roots,
      limits: host.checkLimits ?? checkLimits,
    };
    const check = checkRouteOf(host, checking);
    const contracts = contractLister(tasks, tools, connections.acquire);
    const tokens = { hours: keeper.hours, drain: counting.drain };
    return { engine: testRunEngine(connectedEngine(engine, connections.acquire)), inference, contracts, check, tokens };
  } catch (error) {
    await connections.close();
    await stores.close().catch(() => undefined);
    throw error;
  }
}

function checkRouteOf(host: ServerHost, checking: WorkspaceCheck & { readonly limits: CheckLimits }): CheckRoute {
  const { timeoutMs } = checking.limits;
  const save = host.save === true && { save: host.workspace };
  return { overlays: host.overlays === true, check: workspaceChecker(checking), timeoutMs, ...save };
}
