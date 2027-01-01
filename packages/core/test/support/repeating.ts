import { expect } from "vitest";

import { type EvaluatedRun, type HostTool, type JsonObject, type QuasitError, ToolError } from "@quasit/core";

import { attempt, ending, hostTool, type JournalRecord, type World } from "./journal.js";
import type { Handler } from "./test-run.js";

/** What a run's tasks noted, and which of its tools ran, in order. */
export interface Notes {
  readonly seen: unknown[];
  readonly ran: string[];
}

interface Step {
  readonly path: string;
  readonly kind: string;
}

/** Whether nothing is under way after these records but the tasks above the last of them. */
function isBetweenCalls(records: readonly JournalRecord[]) {
  const steps = records.map(({ name }) => JSON.parse(name) as Step);
  const { kind: lastKind, path: lastPath } = steps.at(-1) ?? { kind: "", path: "" };
  // A task that was just entered has no call under way.
  const place = lastKind === "enter" ? lastPath + "/" : lastPath;
  const ended = new Set(
    steps.filter(({ kind }) => kind === "result" || kind === "answer" || kind === "close").map(({ path }) => path),
  );
  return steps.every(({ path }) => ended.has(path) || place.startsWith(path + "/"));
}

/** What a run ended with, once all of it has. */
async function endOf({ result, settled }: Pick<ReturnType<typeof attempt>, "result" | "settled">) {
  const end = await ending(result);
  await settled;
  return end instanceof Error ? { error: end.name, message: end.message } : { output: end };
}

/**
 * Evaluate a run, and then once more from each point where it could have stopped between two calls. Each time it must
 * end the same, with the same records and the same `seen`, and no tool runs once all of them are saved. `make` makes a
 * new world.
 */
export async function repeated(make: (notes: Notes) => World, run: Partial<EvaluatedRun> = {}) {
  const evaluate = async (saved: readonly JournalRecord[]) => {
    const notes: Notes = { seen: [], ran: [] };
    const made = attempt(make(notes), saved, run);
    return { end: await endOf(made), records: made.journal.records, ...notes };
  };
  const first = await evaluate([]);
  let isWhole = false;
  for (let length = 1; length <= first.records.length; length++) {
    const saved = first.records.slice(0, length);
    if (isBetweenCalls(saved)) {
      isWhole = length === first.records.length;
      const again = await evaluate(saved);
      const ran = isWhole ? [] : first.ran.slice(first.ran.length - again.ran.length);
      expect({ length, ...again }).toEqual({ length, ...first, ran });
    }
  }
  // Else the run was never repeated over all that it saved.
  expect(isWhole).toBe(true);
  return first;
}

const numbers = { type: "object", properties: { n: { type: "number" } }, additionalProperties: false };

/**
 * Tools that end in each way that costs something else: `answers` costs 7 bytes, `reports` 6, `breaks`, which breaks
 * its contract, 18 and `fails` none.
 */
export function costing(ran: string[]): HostTool[] {
  const tool = (name: string, execute: () => Promise<JsonObject>) => {
    const made = hostTool("t/" + name, () => {
      ran.push(name);
      return execute();
    });
    return { ...made, contract: { ...made.contract, output: numbers } };
  };
  return [
    tool("answers", () => Promise.resolve({ n: 1 })),
    tool("reports", () => Promise.reject(new ToolError("ééé"))),
    tool("breaks", () => Promise.resolve({ other: "ééé" })),
    tool("fails", () => Promise.reject(new Error("private"))),
  ];
}

export const toolBindings = ["answers", "reports", "breaks", "fails"].map(name => ({
  alias: name,
  target: "t/" + name,
}));

/** How a call ended, for a task that goes on whatever that is: `answered`, or the message of its failure. */
export const told = (reply: Promise<JsonObject>) =>
  reply.then(
    () => "answered",
    (error: unknown) => (error as QuasitError).message,
  );

/** Makes these calls in turn, whatever they end with. */
export const inTurn =
  (...calls: [string, JsonObject][]): Handler =>
  async ({ call }) => {
    for (const [alias, input] of calls) {
      await told(call(alias, input));
    }
    return {};
  };
