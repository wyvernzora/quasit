import type { RunCall, RunSelection, RunTurn, SavedRun, ToldRun as WireToldRun } from "@quasit/api/internal";
import type { JsonObject } from "@quasit/core";

import type { RunSelectors } from "../../../durable/admission/selectors.js";
import type { ClassifiedRun } from "../../../durable/history/summary/run.js";
import type { InvocationNode, RunTree, TurnNode } from "../../../durable/history/tree/nodes.js";
import type { ToldRun } from "../../../durable/history/tree/read.js";
import type { SelectionAnswer } from "../../../saved/read/reader.js";

export const wireRun = ({ id, ...run }: ClassifiedRun): SavedRun => ({ runId: id, ...run });

const wireTurn = ({ messages, ...turn }: TurnNode): RunTurn => ({
  ...turn,
  ...("value" in messages && { messages: messages.value.map(({ at, ...message }) => ({ at, message })) }),
});

const wireCall = ({ input, output, errorText, retries, children, ...call }: InvocationNode): RunCall => ({
  ...call,
  ...(input && "value" in input && { input: input.value }),
  ...(output && "value" in output && { output: output.value as JsonObject }),
  ...(errorText && "value" in errorText && { errorText: errorText.value }),
  retries: [...retries],
  children: children.map(child => (child.kind === "turn" ? wireTurn(child) : wireCall(child))),
});

/** Without what the run says itself, and says finer. */
const wireTree = ({ error, incomplete, usage, calls }: RunTree): WireToldRun["tree"] => ({
  ...(error !== undefined && { error }),
  ...(incomplete && { incomplete }),
  ...(usage && { usage }),
  calls: calls.map(wireCall),
});

/** Without the digests and the bindings, which are for the server to hold the run to. */
const wireSelectors = ({ basis, snapshot, root, tasks }: RunSelectors): RunSelection => ({
  state: "proven",
  snapshotId: snapshot.id,
  ...(basis.kind === "live" && { activationId: basis.activationId }),
  rootTaskId: root,
  tasks: tasks.map(({ id, version, name }) => ({ taskId: id, versionId: version, name })),
  ...(basis.kind === "test" && basis.case && { case: { caseId: basis.case.id, versionId: basis.case.version } }),
});

/** For who was just found to see the run, to whom only a missing admission is refused. */
const wireSelection = (answer: SelectionAnswer): RunSelection =>
  answer.state === "proven"
    ? wireSelectors(answer.selectors)
    : { state: "unproven", reason: answer.state === "refused" ? "not_admitted" : answer.state };

export const wireToldRun = ({ run, tree, incomplete }: ToldRun, selection: SelectionAnswer): WireToldRun => ({
  run: wireRun(run),
  selection: wireSelection(selection),
  tree: wireTree(tree),
  incomplete: [...incomplete],
});
