import type { RunCall, RunTurn, SavedRun, ToldRun as WireToldRun } from "@quasit/api/internal";
import type { JsonObject } from "@quasit/core";

import type { ClassifiedRun } from "../../../durable/history/summary/run.js";
import type { InvocationNode, RunTree, TurnNode } from "../../../durable/history/tree/nodes.js";
import type { ToldRun } from "../../../durable/history/tree/read.js";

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

export const wireToldRun = ({ run, tree, incomplete }: ToldRun): WireToldRun => ({
  run: wireRun(run),
  tree: wireTree(tree),
  incomplete: [...incomplete],
});
