import { randomUUID } from "node:crypto";

import { DBOS } from "@dbos-inc/dbos-sdk";

import {
  type HostTool,
  inMemoryCatalog,
  type JsonObject,
  limitsFor,
  reportedError,
  type TaskLimits,
  type TaskRevision,
  type TestPlan,
  type ToolPolicy,
} from "@quasit/core";

import { currentTerms } from "../../../dist/durable/admission/terms.js";
import { liveCalls } from "../../../dist/durable/discovery/dispatch.js";
import { discover } from "../../../dist/durable/discovery/list.js";
import { recordedTools } from "../../../dist/durable/discovery/sources.js";
import type { LoadedRun, PreparedRun } from "../../../dist/durable/evaluation.js";
import { openEnvelope, sealEnvelope } from "../../../dist/durable/frames/envelope.js";
import { openFrame } from "../../../dist/durable/frames/seal.js";

import { builtRing } from "./built-ring.ts";
import { outputOf, preparing } from "./evaluated.ts";
import { graphOf } from "./graph.ts";
import type { Scripted } from "./scripted.ts";
import type { DurableWorker } from "./worker.ts";
import { driverOf, type Handler } from "./world.ts";

/** What the server of a run has. A test can change its members as the run goes on. */
export interface Server {
  connections: Scripted["connections"];
  tools: HostTool[];
  policy: ToolPolicy;
  checkOwner: () => Promise<void>;
}

export interface Given {
  readonly test?: TestPlan;
  readonly limits?: Partial<TaskLimits>;
  /** What a task does that not just calls each of its tools in turn. */
  readonly handlers?: Record<string, Handler>;
  /** What the disposal of a task waits for. */
  readonly disposing?: () => Promise<unknown>;
}

/** What a call ended with: its output, or what it reported. */
export const settled = (reply: Promise<JsonObject>) =>
  reply.catch((error: unknown): JsonObject => ({ refused: reportedError(error) ?? "without a reason" }));

/** Calls each of its tools in turn, whatever they end with, and answers with all of that. */
const inTurn: Handler = async ({ call, tools }) => {
  const ends: Record<string, JsonObject> = {};
  for (const { name } of tools) {
    ends[name] = await settled(call(name, {}));
  }
  return ends;
};

/** Start a run of the first task, with the terms that the server has now, and answer its ID. */
export async function startSourced(durable: DurableWorker, server: Server, tasks: TaskRevision[], given: Given = {}) {
  const id = randomUUID();
  const { test, limits, handlers, disposing } = given;
  const body = {
    task: "root",
    input: {},
    limits: limitsFor(limits),
    snapshot: { tasks: tasks.map(({ revision }) => ({ revision, digest: revision })) },
    terms: currentTerms(graphOf(...tasks), server),
    ...(test && { test }),
  };
  const envelope = await sealEnvelope(body, { keys: builtRing, lineage: id });
  preparing.set(id, sealed => prepare(id, sealed, { server, tasks, handlers, disposing }));
  durable.runs().ready();
  await durable.runs().start({ id, input: envelope, timeoutMs: 600_000, attributes: {} });
  return id;
}

interface Hosting {
  readonly server: Server;
  readonly tasks: TaskRevision[];
  readonly handlers: Given["handlers"];
  readonly disposing: Given["disposing"];
}

/** Put a run together from its envelope and from what the server has at the time. */
async function prepare(
  id: string,
  sealed: string,
  { server, tasks, handlers, disposing }: Hosting,
): Promise<PreparedRun> {
  const { task, input, test, limits, terms } = await openEnvelope(sealed, { keys: builtRing, lineage: id });
  const graph = graphOf(...tasks);
  const own = Object.fromEntries(tasks.map(({ manifest }) => [manifest.name, inTurn]));
  const drivers = { typescript: driverOf({ ...own, ...handlers }, disposing) };
  const loaded: LoadedRun = {
    tasks: inMemoryCatalog(tasks),
    discover: ({ closing, clock, late, park }) =>
      discover({ graph, terms, limits, clock, late, park, ...server }, closing),
    hostOf: (listing, { clock, stop }) => ({
      drivers,
      ...recordedTools(graph, terms, listing),
      decorateEdge: liveCalls({ terms, isTest: test !== undefined, clock, stop, ...server }),
    }),
  };
  return { envelope: { task, input, ...(test && { test }), limits }, load: () => Promise.resolve(loaded) };
}

/** Close the library with whatever goes on, and launch it again, which takes up the runs that have not ended. */
export async function restart(durable: DurableWorker) {
  await durable.runs().close(0);
  await durable.launch();
  durable.runs().ready();
}

export const outputOfRun = async (durable: DurableWorker, id: string) => outputOf(id, await durable.runs().result(id));

const sealingOf = (id: string) => ({ keys: builtRing, lineage: id, maxBytes: 200_000_000 });

/** What the run recorded of its sources. */
export async function recordedListing(id: string) {
  const [first] = (await DBOS.listWorkflowSteps(id)) ?? [];
  return (await openFrame(first?.output, { kind: "discovery", path: "0" }, sealingOf(id))).listing;
}

/** How the root's first call ended, as the run recorded it when it made no other call meanwhile. */
export async function recordedResult(id: string) {
  // After the listing, the opening and the entry of the root and the opening of the call.
  const [, , , , result] = (await DBOS.listWorkflowSteps(id)) ?? [];
  return openFrame(result?.output, { kind: "result", path: "0/0" }, sealingOf(id));
}
