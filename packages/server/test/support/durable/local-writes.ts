import { DBOS } from "@dbos-inc/dbos-sdk";
import type { Pool, PoolClient, QueryResult } from "pg";

import type { ChangeHost } from "../../../dist/durable/changes/make.js";
import type { Reservation } from "../../../dist/durable/changes/owner.js";
import { asAdmin } from "../store/admin.ts";

/**
 * What grants the bindings, what polls are decided, and each write that is committed and each session taken for one. An
 * upsert of the same value is a write of its own. The rows that a change only locks are none.
 */
const tables = `
  CREATE TABLE permission (revoked text[] NOT NULL);
  INSERT INTO permission VALUES ('{}');
  CREATE TABLE reservation (id text PRIMARY KEY, running boolean NOT NULL, stopped boolean NOT NULL, decision jsonb);
  CREATE TABLE written (position serial, what text);
  CREATE TABLE dispatched (position serial);
  CREATE FUNCTION note_entry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO written (what) VALUES (NEW.namespace || ' ' || NEW.key || ' ' || NEW.value); RETURN NULL; END $$;
  CREATE FUNCTION note_lease() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO written (what) VALUES ('lease ' || NEW.key); RETURN NULL; END $$;
  CREATE FUNCTION note_removal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO written (what) VALUES ('without ' || OLD.key); RETURN NULL; END $$;
  CREATE TRIGGER entry AFTER UPDATE ON quasit_kv FOR EACH ROW EXECUTE FUNCTION note_entry();
  CREATE TRIGGER lease AFTER UPDATE ON quasit_lease_acquisitions FOR EACH ROW EXECUTE FUNCTION note_lease();
  CREATE TRIGGER no_entry AFTER DELETE ON quasit_kv FOR EACH ROW
    WHEN (OLD.expires_at IS DISTINCT FROM '-infinity') EXECUTE FUNCTION note_removal();
  CREATE TRIGGER no_lease AFTER DELETE ON quasit_lease_acquisitions FOR EACH ROW
    WHEN (OLD.expires_at <> '-infinity') EXECUTE FUNCTION note_removal();`;

/** What a host that stops before it sends a commit says then. */
export const atCommit = "stopped before the commit";

/** Sends a statement, or does not. */
export type Send = (text: string, query: () => Promise<QueryResult>) => Promise<QueryResult>;

export const createWriteTables = (database: string) => asAdmin(tables, database);

/** Every write that was committed, in order: an entry with its value, a lease that was won, and what was removed. */
export async function written(database: string) {
  const { rows } = await asAdmin("SELECT what FROM written ORDER BY position", database);
  return (rows as { what: string }[]).map(({ what }) => what);
}

/** How many changes were begun, whatever became of them. */
export const dispatched = async (database: string) => (await asAdmin("SELECT FROM dispatched", database)).rowCount;

export const revoke = (database: string, alias: string) =>
  asAdmin("UPDATE permission SET revoked = revoked || $1::text", database, [alias]);

/** The poll whose decision this is, as it runs. What is `given` is what its reservation says instead. */
export async function reserve(database: string, decision: Reservation["decision"], given: Partial<Reservation> = {}) {
  const { isRunning = true, isStopped = false } = given;
  const values = [decision.id, isRunning, isStopped, JSON.stringify(given.decision ?? decision)];
  await asAdmin("INSERT INTO reservation VALUES ($1, $2, $3, $4)", database, values);
}

/** What a server gives its runs to change what it stores with, over the tables above. `send` can stand between. */
export function changeHost(
  database: string,
  pool: Pick<Pool, "connect">,
  send: Send = (_, query) => query(),
): ChangeHost {
  return {
    sessions: {
      connect: (async () => {
        // A run that marks itself between its steps takes its session here too, and that is no change.
        await (DBOS.isInWorkflow() || asAdmin("INSERT INTO dispatched DEFAULT VALUES", database));
        return sent(await pool.connect(), send);
      }) as Pool["connect"],
    },
    holdPermission: async (db, { binding }) => {
      const query = "SELECT $1 <> ALL (revoked) AS granted FROM permission FOR SHARE";
      return ((await db.query(query, [binding.alias])).rows[0] as { granted: boolean }).granted;
    },
    holdReservation: async (db, id) => {
      const query = `SELECT running AS "isRunning", stopped AS "isStopped", decision FROM reservation WHERE id = $1
        FOR UPDATE`;
      return (await db.query(query, [id])).rows[0] as Reservation | undefined;
    },
  };
}

/** The session, whose statements fail once its connection is ended, also those that `send` never answers. */
function sent(session: PoolClient, send: Send) {
  const ended = Promise.withResolvers<never>();
  ended.promise.catch(() => undefined);
  const query = (text: string, values?: unknown[]) =>
    Promise.race([send(text, () => session.query(text, values)), ended.promise]);
  const release = (isBroken?: boolean) => {
    if (isBroken) {
      ended.reject(new Error("Connection terminated"));
    }
    session.release(isBroken);
  };
  return Object.assign(Object.create(session) as PoolClient, { query, release });
}
