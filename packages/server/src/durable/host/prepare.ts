import { isDeepStrictEqual } from "node:util";

import type { KeyValueStore, TaskCatalog, TaskDriver, ToolPolicy } from "@quasit/core";

import type { ConnectionHolder } from "../../connections/holder.js";
import { keyValueTools } from "../../engine/tools/key-value.js";
import { isPassing } from "../../store/failure.js";
import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import { admittedCatalog } from "../admission/catalog.js";
import { type Graph, reachedTasks, refuseUnregistered } from "../admission/graph.js";
import { refuseOtherTerms } from "../admission/terms.js";
import { refuseUntestable } from "../admission/test-bindings.js";
import { refuseOtherGrants, refuseOtherRules } from "../admission/test-rules.js";
import { type ChangeHost, localChanges } from "../changes/make.js";
import { runOwner } from "../changes/owner.js";
import { liveCalls } from "../discovery/dispatch.js";
import { isolatedCalls } from "../discovery/isolated.js";
import { discover } from "../discovery/list.js";
import { recordedTools } from "../discovery/sources.js";
import type { Evaluating, LoadedRun } from "../evaluation.js";
import { openEnvelope } from "../frames/envelope.js";
import type { EnvelopeBody } from "../frames/kinds.js";
import type { KeyRing } from "../key-ring.js";
import { type Reading, readPatiently } from "../patient-read.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

/** What the server has now. It can only carry out what a run was admitted with, and has no say in that. */
export interface PreparingHost {
  readonly keys: KeyRing;
  readonly revisions: Pick<TaskRevisionStore, "read">;
  readonly connections: Pick<ConnectionHolder, "acquire">;
  readonly keyValues: KeyValueStore;
  readonly policy: ToolPolicy;
  /** Without it no run changes what the server stores, whatever it was granted. */
  readonly changes?: ChangeHost;
  /** The driver of TypeScript tasks. */
  readonly driver: TaskDriver;
}

/** Puts a run together from its envelope and the stored revisions that this names, and from nothing newer. */
export function preparingOn(host: PreparingHost): Evaluating["prepare"] {
  const { keys, connections, policy, driver } = host;
  const tools = keyValueTools(host.keyValues).filter(({ readOnly }) => readOnly);
  const changesOf = (id: string) => host.changes && localChanges(host.changes, () => runOwner(id));
  return async (id, sealed) => {
    const envelope = await openEnvelope(sealed, { keys, lineage: id });
    // Before anything of the run is read, so that a run that has ended is refused for its plan as well.
    refuseOtherRules(envelope);
    const { terms, limits, test } = envelope;
    const live = { terms, connections, policy };
    const load = async (reading: Reading): Promise<LoadedRun> => {
      const tasks = await storedTasks(id, envelope, host.revisions, reading);
      const graph = await graphOf(envelope, tasks);
      return {
        tasks,
        discover: ({ closing, clock, late, checkOwner, park }) =>
          discover({ ...live, clock, late, checkOwner, park, graph, limits }, closing),
        hostOf: (listing, attempt) => ({
          drivers: { typescript: driver },
          ...recordedTools(graph, terms, listing),
          decorateEdge: test
            ? isolatedCalls({ ...attempt, terms, policy, live: test.live })
            : liveCalls({ ...attempt, ...live, tools, changes: changesOf(id) }),
        }),
      };
    };
    const { task, input, snapshot } = envelope;
    // Core takes no other rule than how calls are answered.
    const plan = test && { live: test.live, answers: test.answers };
    return {
      envelope: { task, input, ...(plan && { test: plan }), limits },
      revision: snapshot.tasks[0]?.revision,
      load,
    };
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
