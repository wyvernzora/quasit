import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect } from "vitest";

import { engineEpoch, runQueue } from "../../dist/durable/library.js";
import { runWorkflowName } from "../../dist/durable/workflow.js";
import { begun, executed, storedSteps } from "../support/durable/recorded.ts";
import { durableTest } from "../support/durable/test.ts";
import { randomName } from "../support/store/database.js";

durableTest("a run is executed only if it was given one string and nothing else", async ({ durable }) => {
  const { database, runs } = durable;
  runs().ready();
  const resultOf = async (...given: readonly unknown[]) => {
    const id = randomName("run");
    const options = { workflowName: runWorkflowName, workflowID: id, queueName: runQueue, appVersion: engineEpoch };
    await DBOS.enqueueWorkflowWithOptions(options, ...given);
    const result = await runs()
      .result(id)
      .catch((error: unknown) => String(error));
    const effects = [begun.includes(id), await executed(database, id), await storedSteps(database, id)];
    return [result, ...effects];
  };
  const refused = ["SafeFailure: record_invalid", false, [], []];
  const steps = [
    [0, "first"],
    [1, "second"],
  ];
  expect({
    none: await resultOf(),
    two: await resultOf("one", "two"),
    "one more that is undefined": await resultOf("one", undefined),
    "no string": await resultOf({ one: 1 }),
    "one string": await resultOf("one"),
  }).toEqual({
    none: refused,
    two: refused,
    "one more that is undefined": refused,
    "no string": refused,
    "one string": ["one 1 2", true, ["first", "second"], steps],
  });
});
