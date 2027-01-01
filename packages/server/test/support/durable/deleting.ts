import { randomUUID } from "node:crypto";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect } from "vitest";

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

/** A run that did all of its work and then ended or was cancelled, and its child, which has ended. */
export async function endedRun(end: "finish" | "cancel" = "finish") {
  const id = randomUUID();
  const childId = randomUUID();
  const run = await DBOS.startWorkflow(parent, { workflowID: id })(childId, large);
  await DBOS.getEvent(id, "waiting");
  await DBOS.send(id, large, "unread");
  if (end === "cancel") {
    await DBOS.cancelWorkflow(id);
  }
  // A cancelled run would notice that only much later if nothing ended its wait.
  await DBOS.send(id, "", "end");
  const result = run.getResult();
  await (end === "cancel" ? expect(result).rejects.toThrow() : result);
  return { id, childId };
}
