import type { Server } from "./server-host.js";

/**
 * React to the server ending on its own: on a lost database, which it has logged and is closing without grace, and on a
 * restart that a pull asked for, which it logs as `restarting`. Either resolves `stop`. The result says whether the
 * database was lost, because only that exits non-zero; a supervisor restarts the server either way.
 */
export function endings(
  server: Server,
  write: (entry: Record<string, unknown>) => void,
  stop: { resolve(value: undefined): void },
) {
  const database = { lost: false };
  void server.lost.then(() => {
    database.lost = true;
    stop.resolve(undefined);
  });
  void server.restart.then(() => {
    write({ level: "info", msg: "restarting" });
    stop.resolve(undefined);
  });
  return database;
}
