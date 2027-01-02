import { expect, it } from "vitest";

import { readSelection } from "../../../src/saved/selection/read.js";

it("is stale where the set is gone by the end of the read, which then found less than there was", async () => {
  const heads = (draftId: string) => ({
    draftId,
    draftSeq: "1",
    codeSeq: "0",
    labelSeq: "0",
    visibleSeq: "1",
    ownerGeneration: "1",
  });
  const drafts = [heads("d1"), heads("d2")];
  const reads = {
    query: (text: string) =>
      Promise.resolve({ rows: text.includes("FROM quasit_workspace") ? drafts.splice(0, 1) : [] }),
  };
  expect(await readSelection(reads as never, { taskIds: [], caseIds: [], list: {} })).toMatchObject({
    state: "stale",
    heads: { draftId: "d2" },
  });
});
