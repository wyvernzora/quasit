import type { ServedTasks } from "./saved.js";

/**
 * React to the server ending on its own, on a lost database, which it has logged and is closing without grace, by
 * resolving `stop`. The result says whether the database was lost, which makes the process exit non-zero.
 */
export function endings(server: Pick<ServedTasks, "lost">, stop: { resolve(value: undefined): void }) {
  const database = { lost: false };
  void server.lost.then(() => {
    database.lost = true;
    stop.resolve(undefined);
  });
  return database;
}
