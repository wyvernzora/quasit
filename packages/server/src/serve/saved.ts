import { Registry } from "@prometheus-io/client";

import { codes, QuasitError } from "@quasit/core";

import { savedListener } from "../api/listener.js";
import { tokenAdmission } from "../api/token/check.js";
import { tokenSettings } from "../api/token/settings.js";
import { inferenceMetrics } from "../engine/inference-metrics.js";
import { installationKeys } from "../secrets/installation-keys.js";
import { healthCheck } from "../server/health-check.js";
import type { OpeningEvents, SavedServerConfig } from "../server/saved/config.js";
import { openSavedServer, type SavedServer } from "../server/saved/open.js";
import { stage } from "../server/stages.js";

import type { ServeOptions } from "./arguments.js";
import type { ServeHost } from "./host.js";

function requireUrl({ DATABASE_URL: url }: ServeHost["env"]) {
  if (!url) {
    throw new QuasitError(codes.invalid, "Set DATABASE_URL to the Postgres database that keeps the saved tasks");
  }
  return url;
}

export type ServedTasks = Awaited<ReturnType<typeof openSavedTasks>>;

/**
 * Serve the saved tasks of a database. The ports are bound first, so that one that is taken fails the start before the
 * lock of the database is taken or a run is carried out. They admit as they always do, and answer `503` until all is open.
 */
export async function openSavedTasks(
  { healthPort, apiPort, graceSeconds, hold }: ServeOptions,
  { env, encryptionKey, inference }: Pick<ServeHost, "env" | "encryptionKey" | "inference">,
  log: NonNullable<SavedServerConfig["log"]>,
  opening: OpeningEvents,
) {
  const database = { url: requireUrl(env), ...installationKeys(encryptionKey) };
  const tokens = tokenSettings(env);
  const registry = new Registry();
  const health = healthCheck(healthPort, registry);
  const opened = Promise.withResolvers<SavedServer["api"]>();
  const api = savedListener(apiPort, opened.promise, tokens && tokenAdmission(tokens, log));
  const stopListening = () => Promise.all([health.close(), api.close()]);
  const counted: typeof inference = async options => {
    const driver = await inference(options);
    inferenceMetrics(registry, driver);
    return driver;
  };
  try {
    await stage("The health port could not be opened", () => health.listen());
    await stage("The API port could not be opened", () => api.listen());
    const graceMs = graceSeconds * 1000;
    const server = await openSavedServer({ ...database, ...opening, log, graceMs, hold, inference: counted });
    opened.resolve(server.api);
    health.open();
    api.open();
    const { runs, lost } = server;
    return {
      ...{ runs, lost, healthPort: health.port, apiPort: api.port, asksForToken: tokens !== undefined },
      close: closeOf(server, stopListening),
    };
  } catch (error) {
    opening.onFailure?.(error);
    await stopListening();
    throw error;
  }
}

/** The close of a server that is served, which rejects if some of a run goes on. A call without a grace ends it. */
function closeOf(server: SavedServer, stopListening: () => Promise<unknown>) {
  const closeAll = async () => {
    const [, { status }] = await Promise.all([stopListening(), server.close()]);
    if (status === "abandoned") {
      throw new QuasitError(codes.timeout, "Some of the runs did not stop");
    }
  };
  let closing: Promise<void> | undefined;
  return ({ graceMs }: { graceMs: number }) => {
    closing ??= closeAll();
    if (graceMs === 0) {
      void server.close().catch(() => undefined);
    }
    return closing;
  };
}
