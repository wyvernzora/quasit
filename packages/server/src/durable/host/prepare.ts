import { isDeepStrictEqual } from "node:util";

import type { KeyValueStore, TaskCatalog, ToolPolicy } from "@quasit/core";

import { isPassing } from "../../store/failure.js";
import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import { admittedCatalog } from "../admission/catalog.js";
import { type Graph, reachedTasks, refuseUnregistered } from "../admission/graph.js";
import { refuseOtherTerms } from "../admission/terms.js";
import { refuseUntestable } from "../admission/test-bindings.js";
import { refuseOtherGrants, refuseOtherRules } from "../admission/test-rules.js";
import { runOwner } from "../changes/owner.js";
import { isolatedCalls } from "../discovery/isolated.js";
import type { RunConnections } from "../discovery/reach.js";
import type { Evaluating } from "../evaluation.js";
import { openEnvelope } from "../frames/envelope.js";
import type { EnvelopeBody, Terms, TestRules } from "../frames/kinds.js";
import type { KeyRing } from "../key-ring.js";
import { type Reading, readPatiently } from "../patient-read.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

import { driversFor, type DrivingHost } from "./drivers.js";
import { askedOf, liveOutside, loadedRun, type Outside } from "./loaded.js";

/** What the server has now. It can only carry out what a run was admitted with, and has no say in that. */
export interface PreparingHost extends DrivingHost {
  readonly keys: KeyRing;
  readonly revisions: Pick<TaskRevisionStore, "read">;
  readonly connections: RunConnections;
  readonly keyValues: KeyValueStore;
  readonly policy: ToolPolicy;
}

/** That of a test run, which is given nothing that could reach anything of the server. */
const isolatedOutside = ({ policy }: Pick<PreparingHost, "policy">, { live }: TestRules, terms: Terms): Outside => ({
  reach: undefined,
  // Those of its private state are no rows of the database.
  leases: () => [],
  calls: attempt => isolatedCalls({ ...attempt, terms, policy, live }),
});

/** Puts a run together from its envelope and the stored revisions that this names, and from nothing newer. */
export function preparingOn(host: PreparingHost): Evaluating["prepare"] {
  const { keys, policy } = host;
  const live = liveOutside(host);
  return async (id, sealed) => {
    const envelope = await openEnvelope(sealed, { keys, lineage: id });
    // Before anything of the run is read, so that a run that has ended is refused for its plan as well.
    refuseOtherRules(envelope);
    const { terms, limits, test } = envelope;
    const load = async (reading: Reading) => {
      const tasks = await storedTasks(id, envelope, host.revisions, reading);
      const graph = await graphOf(envelope, tasks);
      const owner = () => runOwner(id);
      const outside = test ? isolatedOutside(host, test, terms) : live(owner, terms, reading);
      const run = { owner, limits, test, tasks: graph.tasks, leases: outside.leases, reading };
      const driversOf = driversFor(host, run);
      return loadedRun({ tasks, graph, terms, limits, policy, outside, driversOf });
    };
    const asked = askedOf(envelope);
    return { envelope: () => Promise.resolve(asked), revision: envelope.snapshot.tasks[0]?.revision, load };
  };
}

const waiting = { msg: "run waiting for its stored tasks", code: "stored_tasks_unavailable" };

const storedTasks = (id: string, envelope: EnvelopeBody, revisions: PreparingHost["revisions"], reading: Reading) =>
  readPatiently(id, { read: () => admittedCatalog(revisions, envelope), isPassing, waiting }, reading);

/** The tasks that the run reaches. Refuses an envelope whose tasks or terms are not exactly those of that graph. */
async function graphOf({ task, snapshot, terms, test }: EnvelopeBody, catalog: TaskCatalog): Promise<Graph> {
  const { tasks } = await catalog.snapshot();
  const reached = reachedTasks(tasks, task);
  const revisions = reached.map(({ revision }) => revision);
  const admitted = snapshot.tasks.map(({ revision }) => revision);
  if (!isDeepStrictEqual(revisions, admitted)) {
    throw new RecordRefusal(refusalCodes.invalid, "the tasks are not those that the run reaches");
  }
  const graph = { reached, tasks };
  refuseOtherTerms(graph, terms);
  refuseUnregistered(graph, terms.hosts);
  if (test) {
    refuseUntestable(graph, terms.hosts);
    refuseOtherGrants(reached, test);
  }
  return graph;
}
