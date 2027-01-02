import { Pool, type PoolClient } from "pg";

import { type JsonObject, limitsFor, type TaskLimits } from "@quasit/core";

import type { Sessions } from "../../../dist/durable/changes/transaction.js";
import { evaluatingBody, type PreparedRun } from "../../../dist/durable/evaluation.js";
import { openEnvelope, sealEnvelope } from "../../../dist/durable/frames/envelope.js";
import { openFrame } from "../../../dist/durable/frames/seal.js";
import type { ReadSchedule } from "../../../dist/durable/patient-read.js";
import type { RunBody } from "../../../dist/durable/workflow.js";
import { asAdmin, databaseUrl } from "../store/admin.ts";

import { bare } from "./bare.ts";
import { builtRing } from "./built-ring.ts";
import { runsTime } from "./clock.ts";
import { events, prepared } from "./world.ts";

const sealingFor = (id: string) => ({ keys: builtRing, lineage: id });

/** The input of a run that evaluates a task. */
export const envelopeOf = (id: string, task: string, input: JsonObject, limits: Partial<TaskLimits> = {}) =>
  sealEnvelope({ task, input, ...bare, limits: limitsFor({ maxBytes: 1_000_000, ...limits }) }, sealingFor(id));

/** How the runs that a test of this process prepares itself are prepared, by their ID. */
export const preparing = new Map<string, (envelope: string) => Promise<PreparedRun>>();

/** How the reads of these runs and the transactions that mark them reach the database, which a test can change. */
export const marking = {
  read: <T>(statement: () => Promise<T>) => statement(),
  send: <T>(transaction: () => Promise<T>) => transaction(),
};

/** What `marking.send` is given begins with the session of a transaction and ends with the answer to its commit. */
function markingSessions(database: string): Sessions {
  const pool = new Pool({ connectionString: databaseUrl(database), maxUses: 1 });
  pool.on("error", () => undefined);
  const connect = async () => {
    const opened = Promise.withResolvers<PoolClient>();
    const committed = Promise.withResolvers<unknown>();
    const sent = marking.send(async () => {
      opened.resolve(await pool.connect());
      return committed.promise;
    });
    sent.catch(opened.reject);
    const session = await opened.promise;
    const send = session.query.bind(session) as (text: string, values?: unknown[]) => Promise<unknown>;
    const query = (text: string, values?: unknown[]) => {
      if (text !== "COMMIT") {
        return send(text, values);
      }
      send(text).then(committed.resolve, committed.reject);
      return sent;
    };
    return Object.assign(session, { query });
  };
  return { connect };
}

export const isEnvelope = (input: string) => input.startsWith("{");

/** What the root answered, from the result of its run. */
export async function outputOf(id: string, result: unknown) {
  const close = await openFrame(result, { kind: "close", path: "0" }, { ...sealingFor(id), maxBytes: 200_000_000 });
  return close.status === "succeeded" ? close.output : undefined;
}

/** The body of evaluated runs, which logs to the console and notes what it throws towards the library. */
export function evaluatedBody(database: string, schedule?: ReadSchedule): RunBody {
  const body = evaluatingBody({
    keys: builtRing,
    db: {
      query: (text, values) => marking.read(() => asAdmin(text, database, values)),
    },
    sessions: markingSessions(database),
    prepare: async (id, envelope) => {
      const own = preparing.get(id);
      return own ? own(envelope) : prepared(database, id, await openEnvelope(envelope, sealingFor(id)));
    },
    log: entry => {
      console.log(JSON.stringify(entry));
    },
    time: runsTime.source,
    ...(schedule && { schedule }),
  });
  return noting(body);
}

/** The body, which also notes what it throws towards the library. */
export const noting =
  (body: RunBody): RunBody =>
  async (...given) => {
    try {
      return await body(...given);
    } catch (error) {
      events.push(`threw ${String(error)}`);
      throw error;
    }
  };
