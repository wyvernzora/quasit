import { vi } from "vitest";

import type { JsonObject } from "@quasit/core";

import type { PreparedRun } from "../../../dist/durable/evaluation.js";
import { type CraftedStep, type Root, saveSteps, type Steps, stepsOf } from "../../support/durable/crafted.ts";
import { preparing } from "../../support/durable/evaluated.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { interruptions, storedSteps } from "../../support/durable/recorded.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { startSourced } from "../../support/durable/sourced.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import type { Handler } from "../../support/durable/world.ts";

const root = taskOf("root", ["own/tool"]);

export type History = (steps: Steps) => Readonly<Record<number, CraftedStep>>;

/** Done in a run right before its own attempt. It must record no step. */
type Before = (id: string, run: PreparedRun) => Promise<void>;

/** Count the reads of what the run needs to be evaluated. */
export function countLoads(id: string, before?: Before) {
  const prepare = preparing.get(id);
  if (!prepare) {
    throw new Error("The run is not of this process");
  }
  const load = vi.fn();
  preparing.set(id, async sealed => {
    const run = await prepare(sealed);
    await before?.(id, run);
    load.mockImplementation(run.load);
    return { ...run, load };
  });
  return () => load.mock.calls.length;
}

/** A run that the runs were closed over while its sources were asked, so that it has saved nothing. */
export async function closedUnbegun(durable: DurableWorker, input: JsonObject = {}) {
  const execute = vi.fn(() => Promise.resolve({ made: true }));
  const world = scripted({ a: [] });
  const asked = Promise.withResolvers<never[]>();
  world.answer("a", () => asked.promise);
  const server = {
    connections: world.connections,
    tools: [toolOf("own/tool", { execute })],
    policy: () => true,
    checkOwner: () => Promise.resolve(),
  };
  const begun = vi.fn();
  const handler: Handler = async ({ call }) => {
    begun();
    return call("own_tool", {});
  };
  const other = taskOf("other", ["a/one"]);
  const id = await startSourced(durable, server, [root, other], { handlers: { root: handler }, input });
  await vi.waitFor(() => {
    if (world.requests.length === 0) {
      throw new Error("The source was not asked yet");
    }
  }, 10_000);
  const closed = durable.runs().close(1_000);
  asked.resolve([]);
  await closed;
  world.answer("a", []);
  return { id, made: () => ({ begun: begun.mock.calls.length, calls: execute.mock.calls.length }) };
}

interface Changed {
  readonly input?: JsonObject;
  /** What the steps say of the root that the run was not admitted with. */
  readonly root?: Partial<Root>;
  /** Made to what is stored of the steps. */
  readonly change?: (id: string) => Promise<unknown>;
  readonly before?: Before;
}

/** What becomes of a run that saved these steps, once it is taken up. */
export async function takenUp(
  durable: DurableWorker,
  history: History,
  { input = {}, change, before, root: savedRoot = {} }: Changed = {},
) {
  const { database } = durable;
  const { id, made } = await closedUnbegun(durable, input);
  await saveSteps(database, id, history(stepsOf({ target: "root", revision: root.revision, input, ...savedRoot })));
  await change?.(id);
  const saved = await storedSteps(database, id);
  const loads = countLoads(id, before);
  let result: unknown;
  let end = "";
  const log = await logged(async () => {
    await durable.launch();
    durable.runs().ready();
    end = await durable
      .runs()
      .result(id)
      .then(
        answer => {
          result = answer;
          return "succeeded";
        },
        (error: unknown) => (error as Error).message,
      );
  });
  const marks = await interruptions(database, id);
  const left = await storedSteps(database, id);
  const isUntouched = JSON.stringify(left) === JSON.stringify(saved);
  return { id, end, result, marks, isUntouched, made: { loads: loads(), ...made() }, log };
}

/** Nothing was read for an evaluation, no task began and no tool was called. */
export const nothing = { loads: 0, begun: 0, calls: 0 };
