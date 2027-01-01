import { expect, it } from "vitest";

import { decodeBasis, encodeBasis, type ReviewBasis } from "../../../src/saved/review/form.js";
import type { StoredReview } from "../../../src/saved/review/stored.js";

const basis: ReviewBasis = {
  protected: [
    ["task", "t1"],
    ["case name", "t1", "first"],
  ],
  cases: [{ caseId: "c1", versionId: "c1-v1", resultId: "run 7" }],
  required: ["edge"],
  blocked: [null, "w1"],
};

const row: Omit<StoredReview, "finished"> = {
  ...{ id: "r1", operation: "publication", actor: "ann", installationId: "i1", restoreEpoch: "0" },
  ...{ liveId: "a40", targetId: null, snapshotId: "s41", settingsId: "x", contextId: "y", draftSeq: 41n },
  ...{ caseIds: ["c1"], expiresAt: 2_000, now: 1_000, validationId: "v1", acknowledged: [] },
  activationId: null,
};

const bytes = encodeBasis({ ...row, validationId: "v1" }, basis);
const stored = (changed: Partial<StoredReview> = {}, written: Uint8Array = bytes): StoredReview => ({
  ...row,
  finished: { validationId: "v1", basis: written },
  ...changed,
});

const rewritten = (change: (text: string) => string) => Buffer.from(change(Buffer.from(bytes).toString()));

it("reads a basis back for the row that it was written for, whatever became of it since", () => {
  expect(decodeBasis(stored({ acknowledged: ["edge"], activationId: "a41" }))).toEqual(basis);
  expect(decodeBasis(stored({ finished: null }))).toBeUndefined();
});

it.each<[string, StoredReview]>([
  ["a sequence that is not its own", stored({ draftSeq: 42n })],
  ["another actor", stored({ actor: "ben" })],
  ["other evidence", stored({ finished: { validationId: "v2", basis: bytes } })],
  [
    "a protected identity that was changed",
    stored(
      {},
      rewritten(text => text.replace('"t1"]', '"t2"]')),
    ),
  ],
  [
    "a field that the form does not have",
    stored(
      {},
      rewritten(text => text.replace("{", '{"more":1,')),
    ),
  ],
  ["no JSON", stored({}, Buffer.from("secret"))],
])("refuses a basis beside %s, and quotes nothing of it", (_, changed) => {
  expect(() => decodeBasis(changed)).toThrow("The basis of a review cannot be read");
});
