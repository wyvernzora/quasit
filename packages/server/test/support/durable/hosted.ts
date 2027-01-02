import { randomUUID } from "node:crypto";

import { onTestFinished } from "vitest";

import {
  inMemoryKeyValueStore,
  inMemoryLeaseStore,
  type JsonObject,
  type TaskLimits,
  type TestPlan,
} from "@quasit/core";

import { serveMcp, text } from "../../../../driver-mcp/test/mcp-server.js";
import { admitRun } from "../../../dist/durable/admission/admit.js";
import { sealEnvelope } from "../../../dist/durable/frames/envelope.js";
import { type FrameHead, openFrame } from "../../../dist/durable/frames/seal.js";
import type { EnvelopeBody, FrameKind } from "../../../dist/durable/frames/kinds.js";
import { keyValueTools } from "../../../dist/engine/tools/key-value.js";
import { leaseTools } from "../../../dist/engine/tools/lease.js";
import { toolPolicy } from "../../../dist/engine/tools/policy.js";
import { usedIdentity } from "../../../dist/saved/admit/access.js";
import { applySchema } from "../../../dist/store/schema.js";
import { postgresKeyValueStore } from "../../../dist/store/key-values/store.js";
import { postgresTaskRevisionStore, taskRevisionTable } from "../../../dist/store/task-revisions/store.js";
import { binding, catalogOf, manifest, type TaskFiles } from "../task-files.js";
import { asAdmin, createDatabase, databaseUrl, openPool, randomName } from "../store/database.js";

import { builtRing } from "./built-ring.ts";
import { durableProcess } from "./child.ts";
import { connectionOf } from "./guarded-holder.ts";
import { type HostedOptions, rotatedRing } from "./hosting.ts";
import { storedRun, storedSteps } from "./recorded.ts";

export const patience = { timeout: 15_000, interval: 20 };

const open = "{ type: object }";

/** The target of a binding, and further YAML lines of it. */
type Target = string | readonly [target: string, ...lines: string[]];

/** A TypeScript task whose module has this body, with the aliases it calls the targets by. */
export function scriptOf(name: string, body: string, tools: Record<string, Target> = {}) {
  const bindings = Object.entries(tools).map(([alias, given]) => {
    const [target, ...lines] = typeof given === "string" ? [given] : given;
    return binding(alias, target, ...lines);
  });
  return {
    [`tasks/${name}/task.yaml`]: manifest(open, open, bindings.join("")),
    [`tasks/${name}/task.ts`]: `export default async (input: any, { tools }: any) => {\n${body}\n};\n`,
  };
}

/** A database with the server's own tables, dropped when the test finishes. */
export async function hostedDatabase() {
  const database = randomName("quasit_test");
  const drop = await createDatabase(database);
  onTestFinished(async () => {
    await drop();
  });
  const pool = openPool(databaseUrl(database));
  onTestFinished(() => pool.end());
  await applySchema(pool);
  await pool.query(taskRevisionTable);
  return { database, revisions: postgresTaskRevisionStore(pool), keyValues: postgresKeyValueStore(pool) };
}

export type Hosted = Awaited<ReturnType<typeof hostedDatabase>>;

/**
 * An MCP server of this process, so that what reached it outlives the server that is killed. Each tool answers with its
 * name, or waits while it is held.
 */
export async function deskOf(answers: Record<string, string>) {
  const entries: string[] = [];
  const gates = new Map<string, PromiseWithResolvers<undefined>>();
  const enter = async (what: string) => {
    entries.push(what);
    const nth = entries.filter(entry => entry === what).length;
    await gates.get(`${what} ${String(nth)}`)?.promise;
  };
  const tools = Object.entries(answers).map(([name, answer]) => ({
    definition: { name, description: name, inputSchema: { type: "object" as const } },
    call: async () => {
      await enter(name);
      return text(answer);
    },
  }));
  const server = await serveMcp(tools, { onList: () => enter("list") });
  const connections = { desk: { driver: "mcp", url: server.url, auth: { header: "Authorization", secret: "token" } } };
  return {
    /** What reached the server, in order: `list`, or the name of a tool. */
    entries,
    connections,
    stop: server.stop,
    /** Keep the nth of its kind from being answered, and no other, until it is released. */
    hold: (what: string, nth = 1) => {
      gates.set(`${what} ${String(nth)}`, Promise.withResolvers());
    },
    release: (what: string, nth = 1) => {
      gates.get(`${what} ${String(nth)}`)?.resolve(undefined);
    },
  };
}

export type Desk = Awaited<ReturnType<typeof deskOf>>;

/** The tools that were called, in order. */
export const calls = ({ entries }: Desk) => entries.filter(entry => entry !== "list");

interface Admission {
  readonly input?: JsonObject;
  readonly limits?: Partial<TaskLimits>;
  readonly test?: TestPlan;
  readonly connections?: JsonObject;
  /** The fingerprint of a connection, unless it is told by `connections`. */
  readonly identity?: (name: string) => string | null;
  /** Makes what is sealed another than what was admitted. */
  readonly change?: (body: EnvelopeBody) => EnvelopeBody;
}

const identityIn = (connections: JsonObject) => (name: string) => {
  const entry = connections[name];
  return entry === undefined ? null : usedIdentity(connectionOf(name, entry as JsonObject));
};

/** Admit a run of `jobs/root` as the files have it, and seal what it is started with. */
export async function admitted({ revisions }: Pick<Hosted, "revisions">, files: TaskFiles, given: Admission = {}) {
  const { connections = {}, input = {}, change, identity = identityIn(connections), ...rest } = given;
  const host = {
    ...{ catalog: catalogOf(files), revisions, policy: toolPolicy, connections: { identity } },
    tools: [...leaseTools(inMemoryLeaseStore()), ...keyValueTools(inMemoryKeyValueStore())],
  };
  const asked = await admitRun(host, { task: "jobs/root", input, ...rest });
  const body = change?.(asked) ?? asked;
  const id = randomUUID();
  return { id, body, sealed: await sealEnvelope(body, { keys: builtRing, lineage: id }) };
}

export type Admitted = Awaited<ReturnType<typeof admitted>>;

/** A process with the server's own host on the database, which lets runs begin. */
export async function hostedProcess(database: string, options: HostedOptions = {}) {
  const server = durableProcess();
  await server.ask("host", database, options);
  await server.ask("ready");
  return server;
}

export type HostedProcess = Awaited<ReturnType<typeof hostedProcess>>;

export const startRun = (server: HostedProcess, { id, sealed }: Admitted) => server.ask("start", id, { input: sealed });

/** The result of the run as the library keeps it, and what it says. */
export async function hostedClose(server: HostedProcess, id: string) {
  const sealed = await server.ask("result", id);
  return { sealed, close: await opened(sealed, id, { kind: "close", path: "0" }) };
}

/** What the root answered. */
export async function hostedOutput(server: HostedProcess, id: string) {
  const { close } = await hostedClose(server, id);
  return close.status === "succeeded" ? close.output : undefined;
}

const opened = <K extends FrameKind>(sealed: unknown, id: string, head: FrameHead<K>) =>
  openFrame(sealed, head, { keys: rotatedRing, lineage: id, maxBytes: 200_000_000 });

/** What the library stored as the step of this number, opened with either key. */
export async function recordedStep<K extends FrameKind>(
  database: string,
  id: string,
  step: number,
  head: FrameHead<K>,
) {
  const query =
    "SELECT output, function_name AS name FROM dbos.operation_outputs WHERE workflow_uuid = $1 AND function_id = $2";
  const { rows } = await asAdmin(query, database, [id, step]);
  const [row] = rows as { output: string; name: string }[];
  const operation = { position: step, name: row?.name ?? "" };
  return opened((JSON.parse(row?.output ?? "{}") as { json?: unknown }).json, id, { ...head, operation });
}

/** The kind and path of each step the library stored, by its number. */
export const outline = async (database: string, id: string) =>
  (await storedSteps(database, id)).map(([number, name]) => `${String(number)} ${String(name).replace(/:[^:]*$/, "")}`);

export const statusOf = async (database: string, id: string) => (await storedRun(database, id))?.status;
