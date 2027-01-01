import { expect, it } from "vitest";

import { acceptPublicationOf, acceptReviewOf } from "../../support/saved/reviewing.js";

const review = { requestId: "1", operation: "publication", caseIds: ["c1"] };
const rollback = { requestId: "1", operation: "rollback", targetId: "a3", caseIds: [] };
const publish = { requestId: "1", operation: "publication", reviewId: "r1", message: "" };

it("accepts a request to review", async () => {
  const sent = { ...review, draftSeq: "9223372036854775807" };
  expect((await acceptReviewOf(sent)).request).toEqual(sent);
});

it("accepts a request to make a reviewed selection live", async () => {
  const sent = { ...publish, operation: "rollback", targetId: "a3", message: "é".repeat(32_768) };
  expect((await acceptPublicationOf(sent)).request).toEqual(sent);
});

it.each<[string, string, unknown]>([
  ["a case twice", "/caseIds", { ...review, caseIds: ["c1", "c1"] }],
  ["what is live", "", { ...review, liveId: "a1" }],
  ["a target for a publication", "", { ...review, targetId: "a3" }],
  ["a sequence that no column holds", "/draftSeq", { ...review, draftSeq: "9999999999999999999" }],
  ["no target for a rollback", "", { ...rollback, targetId: undefined }],
])("refuses to review with %s", async (_, pointer, sent) => {
  await expect(acceptReviewOf(sent)).rejects.toMatchObject({ reason: "malformed", pointer });
});

it.each<[string, string, string, unknown]>([
  ["a selection beside the review", "malformed", "", { ...publish, snapshotId: "s42" }],
  ["a rollback without its target", "malformed", "", { ...publish, operation: "rollback" }],
  ["a message with a NUL", "malformed", "/message", { ...publish, message: "a\0" }],
  ["a message over its bytes", "message_too_long", "/message", { ...publish, message: "é".repeat(32_769) }],
])("refuses to publish with %s", async (_, reason, pointer, sent) => {
  await expect(acceptPublicationOf(sent)).rejects.toMatchObject({ reason, pointer });
});
