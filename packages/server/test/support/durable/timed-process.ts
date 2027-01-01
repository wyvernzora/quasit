import { AsyncResource } from "node:async_hooks";

import { DBOS } from "@dbos-inc/dbos-sdk";

import { workUnderWay } from "../../../dist/durable/closing.js";
import { openJournal } from "../../../dist/durable/journal/open.js";
import { readRunTime } from "../../../dist/durable/journal/workflow-time.js";
import { privateOperations } from "../../../dist/durable/private/operations.js";
import type { RunBody } from "../../../dist/durable/workflow.js";

import { builtRing } from "./built-ring.ts";
import { savedSteps } from "./library.ts";
import { record, released } from "./recorded.ts";

/** A context outside any run. */
const elsewhere = new AsyncResource("elsewhere");

const timeOrRefusal = (id: string) => readRunTime(id).catch(String);

/** Asks for the time of a run, and for its own. A child has the deadline of the run that starts it. */
const foreign = DBOS.registerWorkflow(
  async (run: string) => [await timeOrRefusal(run), await timeOrRefusal(String(DBOS.workflowID))],
  { name: "foreign" },
);

/** Runs that read their time, note it with what others were told of it, and wait while they are held. */
export const bodyOf =
  (database: string): RunBody =>
  async id => {
    // Asked first, so that a step the reading recorded would show among the stored ones and not end the run.
    const saved = await savedSteps(id);
    // All but the first are this body's own, which no journal of core's has.
    const steps = new Map([...saved].filter(([step]) => step === 0));
    const time = await readRunTime(id);
    const discover = () => Promise.resolve([]);
    const recording = { id, keys: builtRing, keyId: "fake", maxBytes: 1000, steps, discover, storing: workUnderWay() };
    const operations = privateOperations(Date.now);
    const stops = { stop: () => undefined, cutoff: new AbortController().signal };
    await openJournal({ ...recording, operations, handedOff: new Set(), ...stops, now: Date.now });
    const inStep = await DBOS.runStep(() => timeOrRefusal(id), { name: "step" });
    const child = await DBOS.startWorkflow(foreign)(id);
    const inForeign = await child.getResult();
    const outside = await elsewhere.runInAsyncScope(() => timeOrRefusal(id));
    await record(database, id, JSON.stringify({ time, inStep, inForeign, outside }));
    await released(id, database);
    return "";
  };
