import type { RunCall, RunTurn, SavedTask, ToldRun } from "@quasit/api/internal";

import type { Call, Payload } from "./call-tree.js";

/** What carries out tasks. Anything else carries out a tool. */
const taskDrivers: readonly string[] = ["typescript", "inference"] satisfies SavedTask["driver"][];

const payloadOf = (value: unknown): Payload => ({ value });

/**
 * What the model of a call was told and answered. A turn that was made again has its prompts once, with its first
 * request, and only the answer to its last request counts.
 */
function conversationOf(turns: readonly RunTurn[]) {
  const lastAttempts = new Map(turns.map(({ index, attempt }) => [index, attempt]));
  return turns.flatMap(({ index, attempt, messages = [] }) =>
    messages
      .map(({ message }) => message)
      .filter(({ role }) => role !== "assistant" || attempt === lastAttempts.get(index)),
  );
}

/** The server tells whoever calls its API what a refused call needs. The test panel has other words for the same. */
const inPanelWords = (errorText: string) =>
  errorText.replace("Name it in live or give it an answer", "Choose Live or Mocked for it");

function endingOf({ status, startedAt, finishedAt, incomplete, output, error, errorText }: RunCall) {
  const isGoingOn = status === "unfinished" && !incomplete;
  return {
    status: isGoingOn ? ("running" as const) : status,
    ...(finishedAt !== undefined && { durationMs: finishedAt - startedAt }),
    ...(output && { output: payloadOf(output) }),
    ...(error !== undefined && { error }),
    ...(errorText !== undefined && { errorText: inPanelWords(errorText) }),
  };
}

/** The call with those that it made. */
function callOf(told: RunCall): Call {
  const { path, name, target, driver, startedAt, input, retries, usage, incomplete, uncertainEffect } = told;
  const turns = told.children.filter(child => child.kind === "turn");
  return {
    ...{ id: path, name, driver, task: taskDrivers.includes(driver), startedAt, ...endingOf(told) },
    ...(target && { target }),
    ...(input !== undefined && { input: payloadOf(input) }),
    ...(usage && { usage }),
    ...(incomplete && { incomplete }),
    ...(uncertainEffect && { uncertainEffect }),
    messages: conversationOf(turns),
    ...(turns.some(({ messages }) => !messages) && { hidesConversation: true }),
    retries: retries.map(({ reason }) => reason),
    children: told.children.filter(child => child.kind === "invocation").map(callOf),
  };
}

/** The calls of a saved run as the page draws them, each by its path in the run. */
export const callsOf = ({ calls }: ToldRun["tree"]): Call[] => calls.map(callOf);
