import type { SavedFailure } from "@quasit/api/internal";

import { ApiError } from "../../api/client.js";
import { type SavedTool, targetKey } from "../../draft/task-values.js";

import type { Typed } from "./run.js";

export type Obstacle = NonNullable<SavedFailure["refusals"]>[number];

export const obstaclesOf = (error: unknown): readonly Obstacle[] =>
  ((error instanceof ApiError ? error.details.refusals : undefined) as readonly Obstacle[] | undefined) ?? [];

/** Where a value breaks its schema and how, such as `items.0.name is missing`, if the server told it. */
function misfitText({ code, pointer = "", message }: Obstacle) {
  if (message === undefined) {
    return undefined;
  }
  const names = pointer
    .split("/")
    .slice(1)
    .map(name => name.replaceAll("~1", "/").replaceAll("~0", "~"));
  // Of an answer the first name tells whether this is about what it gives or about the input that it was recorded for.
  const part = code === "schema_mismatch" ? names.shift() : undefined;
  return (names.join(".") || "it") + " " + message + (part === "input" ? ", in the input it was recorded for" : "");
}

/** What the server said of the values typed in a panel, to be shown where each was typed. */
interface ValueFaults {
  readonly input: string | undefined;
  /** By `targetKey` of what the answer is for. */
  readonly answers: ReadonlyMap<string, string>;
}

/** A start that was refused: what is wrong with what was typed then. */
export interface Refused {
  readonly typed: Typed;
  readonly faults: ValueFaults;
}

export function valueFaults(error: unknown): ValueFaults {
  const misfits = obstaclesOf(error).flatMap(obstacle => {
    const text = misfitText(obstacle);
    return text === undefined ? [] : [{ obstacle, text }];
  });
  const input = misfits.find(({ obstacle }) => obstacle.code === "input_refused")?.text;
  return {
    input: input && "The task does not take this: " + input + ".",
    answers: new Map(
      misfits
        .filter(({ obstacle }) => obstacle.code === "schema_mismatch")
        .map(({ obstacle, text }) => [
          targetKey(obstacle as SavedTool["target"]),
          "This is not an answer that it gives: " + text + ".",
        ]),
    ),
  };
}

const noFaults: ValueFaults = { input: undefined, answers: new Map() };

/** What of it is still about what is typed now. The server alone can tell whether another value fits. */
export function standingFaults(refused: Refused | undefined, { input, modes, mocks }: Typed): ValueFaults {
  if (!refused) {
    return noFaults;
  }
  const { typed: sent, faults } = refused;
  const isAsSent = (id: string) => sent.modes.get(id) === modes.get(id) && sent.mocks.get(id) === mocks.get(id);
  return {
    input: sent.input === input ? faults.input : undefined,
    answers: new Map([...faults.answers].filter(([id]) => isAsSent(id))),
  };
}
