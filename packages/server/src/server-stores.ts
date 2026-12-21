import { inMemoryTriggerStore, type RunStore, type TriggerStore } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";
import { openPostgres } from "@quasit/store-postgres";

import type { ServerHost } from "./server-host.js";
import { stage } from "./stages.js";

export interface ServerStores {
  /** Where run history is kept, as the ready line names it. */
  readonly history: "postgres" | "files";
  readonly runs: RunStore;
  readonly triggers: TriggerStore;
  /** Resolves if the database's lock connection is lost before `close()`. Never resolves without one, never rejects. */
  readonly lost: Promise<void>;
  /** Closes the database, if there is one. */
  close(): Promise<void>;
}

/**
 * With `DATABASE_URL` in the host's environment, keep run history and trigger state in that Postgres database and write
 * nothing under the state directory. Otherwise keep history under the state directory and trigger state in memory. A
 * trigger store the host passes is used either way. The URL is a secret: no failure here quotes it.
 */
export async function openStores(host: ServerHost): Promise<ServerStores> {
  const url = host.env.DATABASE_URL;
  if (!url)
    return {
      history: "files",
      runs: filesystemRunStore(host.state ?? host.workspace),
      triggers: host.triggers ?? inMemoryTriggerStore(),
      lost: new Promise<void>(() => undefined),
      close: () => Promise.resolve(),
    };
  const db = await stage("The database could not be opened", () => openPostgres(url));
  return {
    history: "postgres",
    runs: db.runs,
    triggers: host.triggers ?? db.triggers,
    lost: db.lost,
    close: () => db.close(),
  };
}
