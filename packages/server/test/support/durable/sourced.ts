import { randomUUID } from "node:crypto";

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
import { readTestRules } from "../../../dist/durable/admission/test-rules.js";
import { liveCalls } from "../../../dist/durable/discovery/dispatch.js";
import { isolatedCalls } from "../../../dist/durable/discovery/isolated.js";
import { discover } from "../../../dist/durable/discovery/list.js";
import type { Reach } from "../../../dist/durable/discovery/reach.js";
import { recordedTools } from "../../../dist/durable/discovery/sources.js";
import type { LoadedRun, PreparedRun } from "../../../dist/durable/evaluation.js";
import { askedOf } from "../../../dist/durable/host/loaded.js";
import { openEnvelope, sealEnvelope } from "../../../dist/durable/frames/envelope.js";

import { builtRing } from "./built-ring.ts";
import { outputOf, preparing } from "./evaluated.ts";
import { savedBody } from "./forged.ts";
import { graphOf, readingOnly } from "./graph.ts";
import { reachOver } from "./reach.ts";
import type { Scripted } from "./scripted.ts";
import type { DurableWorker } from "./worker.ts";
import { driverOf, type Handler } from "./world.ts";

/** What the server of a run has. A test can change its members as the run goes on. */
export interface Server {
  connections: Scripted["connections"];
  tools: HostTool[];
  policy: ToolPolicy;
  checkOwner: () => Promise<void>;
  /** Anything but the connections over a database that finds nothing amiss. */
  reach?: Reach;
}

export interface Given {
  readonly test?: TestPlan;
  readonly limits?: Partial<TaskLimits>;
  readonly input?: JsonObject;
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
  const { input = {}, handlers, disposing } = given;
  const limits = limitsFor(given.limits);
  const test = readTestRules({ plan: given.test, modelGrants: undefined }, limits);
  const body = {
    task: "root",
    input,
    limits,
    snapshot: { tasks: tasks.map(({ revision }) => ({ revision, digest: revision })) },
    terms: currentTerms(graphOf(...tasks), server, test && "private"),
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
  const { task, input, test, limits, terms, snapshot } = await openEnvelope(sealed, { keys: builtRing, lineage: id });
  const asked = askedOf({ task, input, limits, ...(test && { test }) });
  const graph = graphOf(...tasks);
  const own = Object.fromEntries(tasks.map(({ manifest }) => [manifest.name, inTurn]));
  const drivers = { typescript: driverOf({ ...own, ...handlers }, disposing) };
  const registered = readingOnly(server.tools);
  const loaded: LoadedRun = {
    tasks: inMemoryCatalog(tasks),
    discover: ({ closing, clock, late, park, fence, stopping }) => {
      const reach = test ? undefined : reachOver(server.connections);
      return discover({ graph, terms, limits, clock, late, park, fence, stopping, reach, ...server }, closing);
    },
    hostOf: (listing, { clock, late, stop, fence, operations, handedOff }) => ({
      drivers,
      ...recordedTools(graph, terms, listing, registered),
      decorateEdge: test
        ? isolatedCalls({ terms, clock, stop, fence, operations, live: test.live, ...server })
        : liveCalls({
            ...{ terms, registered, clock, late, stop, fence, handedOff },
            ...{ reach: reachOver(server.connections), ...server },
          }),
    }),
  };
  const revision = snapshot.tasks[0]?.revision;
  return {
    envelope: () => Promise.resolve(asked),
    revision,
    load: () => Promise.resolve(loaded),
  };
}

/** Close the library with whatever goes on, and launch it again, which takes up the runs that have not ended. */
export async function restart(durable: DurableWorker) {
  await durable.runs().close(0);
  await durable.launch();
  durable.runs().ready();
}

export const outputOfRun = async (durable: DurableWorker, id: string) => outputOf(id, await durable.runs().result(id));

/** What the run recorded of its sources. */
export async function recordedListing(id: string) {
  return (await savedBody({ id, step: 0, head: { kind: "discovery", path: "0" } })).listing;
}

/** How the root's first call ended, as the run recorded it when it made no other call meanwhile. */
export const recordedResult = (id: string) =>
  // After the listing, the opening and the entry of the root and the opening of the call.
  savedBody({ id, step: 4, head: { kind: "result", path: "0/0" } });
