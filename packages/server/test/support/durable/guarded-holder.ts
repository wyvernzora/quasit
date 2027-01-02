import type { Secrets } from "@quasit/connections";
import type { JsonObject } from "@quasit/core";

import { guardedDrivers, type Guarded } from "../../../dist/durable/discovery/sending/drivers.js";
import type { SavedConnection } from "../../../dist/saved/activate/settings/form.js";
import { LiveConnections } from "../../../dist/saved/install/connections.js";

/** The entry of a driver as a saved connection whose ID is its name. */
export function connectionOf(name: string, entry: JsonObject): SavedConnection {
  const { driver, url, baseUrl = url, auth } = entry as Record<string, string | undefined>;
  const credential = auth as unknown as { header: string; secret: string } | undefined;
  return {
    ...{ id: name as SavedConnection["id"], name, driver: String(driver), address: String(baseUrl) },
    ...{ auth: credential ? { ...credential, account: "one" } : null, tools: "all" },
  };
}

/** The connections of the server with the drivers of durable runs, by the names of the entries that are applied last. */
export function guardedHolder(secrets: Secrets) {
  const live = new LiveConnections(guardedDrivers);
  let names: string[] = [];
  const holder = {
    acquire: () => live.lease(names),
    identity: (name: string) => {
      const lease = live.lease([name]);
      lease.release();
      return lease.identity(name);
    },
    apply: (entries: JsonObject) => {
      names
        .filter(name => !Object.hasOwn(entries, name))
        .forEach(name => {
          live.drop(name);
        });
      names = Object.keys(entries);
      for (const [name, entry] of Object.entries(entries)) {
        live.install(connectionOf(name, entry as JsonObject), secrets);
      }
    },
    close: () => live.close(),
  };
  return holder as typeof holder & Guarded;
}
