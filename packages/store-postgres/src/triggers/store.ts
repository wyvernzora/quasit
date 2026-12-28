import type { TriggerState, TriggerStore } from "@quasit/core";

import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

// ponytail: a write whose client-side timeout fired may still be applied after a newer one and bring back an older
// cursor, so a source must tolerate seeing items again. Add a version column and upsert only over an older version if
// stale state must never win.
const upsertState = `INSERT INTO quasit_trigger_states (trigger_id, state) VALUES ($1, $2)
ON CONFLICT (trigger_id) DO UPDATE SET state = excluded.state`;

/** Stores each state as the JSON text of the whole value, so `set` replaces it and reads are fresh copies. */
export function postgresTriggerStore(db: Queryable): TriggerStore {
  // Writes for one trigger wait for the previous one, so of calls that are not awaited the last one is kept.
  const tails = new Map<string, Promise<unknown>>();
  return {
    async get(id) {
      validText(id);
      // Parsed inside the guard, so stored text that is not JSON is kept only as the cause.
      const read = db.query("SELECT state FROM quasit_trigger_states WHERE trigger_id = $1", [id]).then(({ rows }) => {
        const row = rows[0] as { state: string } | undefined;
        return row && (JSON.parse(row.state) as TriggerState);
      });
      return guarded(read);
    },
    async set(id, state) {
      validText(id);
      // Serialized before the first await, so later changes to the caller's value are not stored.
      const text = JSON.stringify(state);
      // Each write replaces the whole state, so one that failed does not hold back the next.
      const previous = tails.get(id) ?? Promise.resolve();
      const write = previous.catch(() => undefined).then(() => guarded(db.query(upsertState, [id, text])));
      tails.set(id, write);
      const clear = () => {
        if (tails.get(id) === write) {
          tails.delete(id);
        }
      };
      void write.then(clear, clear);
      await write;
    },
  };
}
