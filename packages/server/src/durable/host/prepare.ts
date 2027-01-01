import { isDeepStrictEqual } from "node:util";

import type { EdgeDecorator, KeyValueStore, TaskCatalog, TaskDriver, ToolPolicy } from "@quasit/core";

import { keyValueTools } from "../../engine/tools/key-value.js";
import { isPassing } from "../../store/failure.js";
import type { Queryable } from "../../store/queryable.js";
import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import { admittedCatalog } from "../admission/catalog.js";
import { allowanceFor } from "../admission/model-grants.js";
import { type Graph, reachedTasks, refuseUnregistered } from "../admission/graph.js";
import { refuseOtherTerms } from "../admission/terms.js";
import { refuseUntestable } from "../admission/test-bindings.js";
import { refuseOtherGrants, refuseOtherRules } from "../admission/test-rules.js";
import { type ChangeHost, localChanges } from "../changes/make.js";
import { runOwner } from "../changes/owner.js";
import { liveCalls } from "../discovery/dispatch.js";
import { isolatedCalls } from "../discovery/isolated.js";
import { discover } from "../discovery/list.js";
import type { Reach, RunConnections } from "../discovery/reach.js";
import { recordedTools } from "../discovery/sources.js";
import type { Evaluating, LoadedRun } from "../evaluation.js";
import { openEnvelope } from "../frames/envelope.js";
import type { EnvelopeBody, Terms, TestRules } from "../frames/kinds.js";
import type { KeyRing } from "../key-ring.js";
import { type AskingModels, recordedInference } from "../models/recorder.js";
import { type Reading, readPatiently } from "../patient-read.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

import type { Stoppable } from "./attempt.js";

/** What the server has now. It can only carry out what a run was admitted with, and has no say in that. */
export interface PreparingHost {
  readonly keys: KeyRing;
  readonly revisions: Pick<TaskRevisionStore, "read">;
  readonly connections: RunConnections;
  readonly keyValues: KeyValueStore;
  readonly policy: ToolPolicy;
  /** What runs change what the server stores with, and are checked by before each request to a source. */
  readonly changes: ChangeHost;
  /** Where the saved steps and the spend of runs are stored. */
  readonly db: Queryable;
  /** The driver of TypeScript tasks. */
  readonly driver: TaskDriver;
  /** That of inference tasks. Each of its requests to a model goes by `sender`. */
  readonly inference: TaskDriver;
  readonly sender: AskingModels["sender"];
}

/** How a run reaches what is outside of its tasks. */
interface Outside {
  /** Without it the run has no source of tools. */
  readonly reach: Reach | undefined;
  /** What the whole tree of its tasks holds by now. */
  readonly leases: Reach["leases"];
  readonly calls: (attempt: Stoppable) => EdgeDecorator;
}

/** That of a run that acts on what the server has. Its whole tree shares the leases that this execution of it wins. */
function liveOutside({ connections, keyValues, policy, changes: host }: PreparingHost) {
  const tools = keyValueTools(keyValues).filter(({ readOnly }) => readOnly);
  return (id: string, terms: Terms, reading: Reading): Outside => {
    const owner = () => runOwner(id);
    const changes = localChanges(host, owner);
    const reach = { connections, host, owner, leases: changes.held, reading };
    return {
      reach,
      leases: changes.held,
      calls: attempt => liveCalls({ ...attempt, terms, policy, tools, changes, reach }),
    };
  };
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
  const { keys, policy, driver, inference } = host;
  const live = liveOutside(host);
  return async (id, sealed) => {
    const envelope = await openEnvelope(sealed, { keys, lineage: id });
    // Before anything of the run is read, so that a run that has ended is refused for its plan as well.
    refuseOtherRules(envelope);
    const { terms, limits, test } = envelope;
    const load = async (reading: Reading): Promise<LoadedRun> => {
      const tasks = await storedTasks(id, envelope, host.revisions, reading);
      const graph = await graphOf(envelope, tasks);
      const { reach, leases, calls } = test ? isolatedOutside(host, test, terms) : live(id, terms, reading);
      const asking = { ...askingFor(host, envelope, graph), owner: () => runOwner(id), leases, reading };
      return {
        tasks,
        discover: ({ closing, ...conditions }) =>
          discover({ terms, policy, reach, ...conditions, graph, limits }, closing),
        hostOf: (listing, attempt) => ({
          drivers: { typescript: driver, inference: recordedInference(inference, asking, attempt) },
          ...recordedTools(graph, terms, listing),
          decorateEdge: calls(attempt),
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

/** A test run spends its grants. Any other is charged too, with no less than core lets it spend. */
function askingFor({ sender, db, changes }: PreparingHost, { limits, test }: EnvelopeBody, { tasks }: Graph) {
  const { maxModelRequests: maxRequests, maxTokens } = limits;
  const allowanceOf: AskingModels["allowanceOf"] = ({ provider, model }, { manifest, revision }) => {
    const grant = { task: manifest.name, revision, provider, model };
    return test
      ? allowanceFor(test.modelGrants, grant)
      : { grant, limits: { maxRequests, maxTokens, tokenCeiling: "soft" } };
  };
  return { sender, tasks, allowanceOf, host: { ...changes, db } };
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
