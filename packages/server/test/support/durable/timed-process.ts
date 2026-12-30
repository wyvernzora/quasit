import { AsyncResource } from "node:async_hooks";

import { DBOS } from "@dbos-inc/dbos-sdk";

import { workUnderWay } from "../../../dist/durable/closing.js";
import { openJournal } from "../../../dist/durable/journal/open.js";
import { readRunTime } from "../../../dist/durable/journal/workflow-time.js";
import { savedSteps } from "../../../dist/durable/library.js";
import type { RunBody } from "../../../dist/durable/workflow.js";

import { builtRing } from "./built-ring.ts";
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
    const steps = await savedSteps(id);
    const time = await readRunTime(id);
    const discover = () => Promise.resolve([]);
    await openJournal({ id, keys: builtRing, keyId: "fake", maxBytes: 1000, steps, discover, storing: workUnderWay() });
    const inStep = await DBOS.runStep(() => timeOrRefusal(id), { name: "step" });
    const child = await DBOS.startWorkflow(foreign)(id);
    const inForeign = await child.getResult();
    const outside = await elsewhere.runInAsyncScope(() => timeOrRefusal(id));
    await record(database, id, JSON.stringify({ time, inStep, inForeign, outside }));
    await released(id, database);
    return "";
  };
