import { randomUUID } from "node:crypto";

import { DBOS } from "@dbos-inc/dbos-sdk";

import { localChange } from "../../../dist/durable/local-change.js";

/** Large enough for Postgres to keep it out of the row. */
const large = randomUUID().repeat(5_000);

const child = DBOS.registerWorkflow(() => DBOS.runStep(() => Promise.resolve(large), { name: "answer" }), {
  name: "deleting-child",
});

/** Leaves a row in each table that the library has for a workflow, then waits for the message that lets it end. */
const parent = DBOS.registerWorkflow(
  async (childId: string, payload: string) => {
    await DBOS.runStep(() => Promise.resolve(payload), { name: "answer" });
    const started = await DBOS.startWorkflow(child, { workflowID: childId })();
    await started.getResult();
    await DBOS.writeStream("stream", payload);
    await localChange("change", () => Promise.resolve(payload));
    await DBOS.setEvent("waiting", payload);
    await DBOS.recv("end");
    return payload;
  },
  { name: "deleting-parent" },
);

/** A run that has done all of its work but ends only with `end`, and its child, which has ended. */
export async function startedRun() {
  const id = randomUUID();
  const childId = randomUUID();
  const run = await DBOS.startWorkflow(parent, { workflowID: id })(childId, large);
  await DBOS.getEvent(id, "waiting");
  await DBOS.send(id, large, "unread");
  return {
    id,
    childId,
    end: async () => {
      await DBOS.send(id, "", "end");
      await run.getResult();
    },
  };
}
