import type { EdgeDecorator, TaskDriver, ToolPolicy } from "@quasit/core";

import { keyValueTools } from "../../engine/tools/key-value.js";
import type { LeaseAcquisition } from "../../store/leases/acquisition.js";
import type { Graph } from "../admission/graph.js";
import { localChanges } from "../changes/make.js";
import type { ChangeOwner } from "../changes/owner.js";
import { liveCalls } from "../discovery/dispatch.js";
import { discover } from "../discovery/list.js";
import type { Reach } from "../discovery/reach.js";
import { recordedTools } from "../discovery/sources.js";
import type { LoadedRun, RunAsked } from "../evaluation.js";
import type { EnvelopeBody, Terms } from "../frames/kinds.js";
import type { Reading } from "../patient-read.js";

import type { Stoppable } from "./attempt.js";
import type { PreparingHost } from "./prepare.js";

/** How a run reaches what is outside of its tasks. */
export interface Outside {
  /** Without it the run has no source of tools. */
  readonly reach: Reach | undefined;
  /** What the whole tree of its tasks holds by now. */
  readonly leases: Reach["leases"];
  readonly calls: (attempt: Stoppable) => EdgeDecorator;
}

/**
 * That of a run, or of a poll, that acts on what the server has. Its whole tree shares the leases that it was started
 * with and those that this execution of it wins. `owner` is asked at each call, in the step of a run that makes it.
 */
export function liveOutside({
  connections,
  keyValues,
  policy,
  changes: host,
}: Pick<PreparingHost, "connections" | "keyValues" | "policy" | "changes">) {
  const tools = keyValueTools(keyValues).filter(({ readOnly }) => readOnly);
  return (
    owner: () => ChangeOwner,
    terms: Terms,
    reading: Reading,
    given: readonly LeaseAcquisition[] = [],
  ): Outside => {
    const changes = localChanges(host, owner, given);
    const reach = { connections, host, owner, leases: changes.held, reading };
    return {
      reach,
      leases: changes.held,
      calls: attempt => liveCalls({ ...attempt, terms, policy, tools, changes, reach }),
    };
  };
}

/** Core takes no other rule of a test than how its calls are answered. */
export const askedOf = ({
  task,
  input,
  test,
  limits,
}: Pick<EnvelopeBody, "task" | "input" | "test" | "limits">): RunAsked => ({
  ...{ task, input, limits },
  ...(test && { test: { live: test.live, answers: test.answers } }),
});

/** What a run is carried out with, all of which was read. */
export interface Carrying extends Pick<LoadedRun, "tasks">, Pick<EnvelopeBody, "terms" | "limits"> {
  readonly graph: Graph;
  /** What it may bind of what its sources list. */
  readonly policy: ToolPolicy;
  readonly outside: Outside;
  readonly driversOf: (attempt: Stoppable) => Readonly<Record<string, TaskDriver>>;
}

export const loadedRun = ({ tasks, graph, terms, limits, policy, outside, driversOf }: Carrying): LoadedRun => ({
  tasks,
  discover: ({ closing, ...conditions }) =>
    discover({ terms, policy, reach: outside.reach, ...conditions, graph, limits }, closing),
  hostOf: (listing, attempt) => ({
    drivers: driversOf(attempt),
    ...recordedTools(graph, terms, listing),
    decorateEdge: outside.calls(attempt),
  }),
});
