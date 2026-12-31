import { expect, it } from "vitest";

import { type Identity, type Membership, protectedIdentities } from "../../../src/saved/changes/protected.js";
import {
  type Basis,
  type Conflict,
  type DraftStamps,
  type Present,
  type PublishReview,
  type Review,
  reviewEligibility,
  type RollbackReview,
} from "../../../src/saved/review/basis.js";

const expiresAt = 1_800_000_000_000;

const basis = {
  actor: "actor-1",
  installation: "installation-1",
  restoreEpoch: "epoch-1",
  live: "activation-7",
  context: "context-1",
  candidate: "snapshot-41",
} satisfies Omit<Basis, "operation">;

const subject = { candidate: basis.candidate, context: basis.context };

const evidence = {
  ...basis,
  expiresAt,
  validation: { ...subject, complete: true },
  requiredCases: ["c1", "c2"],
  caseProofs: ["c1", "c2"].map(id => ({ ...subject, id })),
  requiredAcknowledgements: ["w1"],
  acknowledgements: [{ ...subject, id: "w1" }],
};

/** A task t1 beside t2, which owns the case c1. */
const snapshot = (taskDigest: string, caseDigest: string): Membership => ({
  tasks: [
    { id: "t1", name: "one", digest: taskDigest },
    { id: "t2", name: "two", digest: "a" },
  ],
  cases: [{ id: "c1", taskId: "t2", name: "first", digest: caseDigest }],
});

const live = snapshot("a", "a");
const taskEdited = snapshot("b", "a");
const caseEdited = snapshot("a", "b");

const publishing = (candidate: Membership, reads: readonly Identity[] = []): PublishReview => ({
  ...evidence,
  operation: "publish",
  capturedSequence: 41n,
  protectedIdentities: protectedIdentities(live, candidate, reads),
});

const rollingBack: RollbackReview = { ...evidence, operation: "rollback" };

/** The draft with all that `review` protects last touched by the reviewed save, except for the `later` stamps. */
const stamps = (review: PublishReview, ...later: DraftStamps["identities"]): DraftStamps => ({
  identities: [...review.protectedIdentities.map(identity => [identity, 41n] as const), ...later],
  replacement: 0n,
});

/** A command for just what `review` is for, in the last millisecond in which it holds. */
const command = ({ operation }: Review, draft?: DraftStamps): Present => ({
  ...basis,
  operation,
  now: expiresAt - 1,
  draft,
});

const eligible = { eligible: true, candidate: "snapshot-41" };
const refused = (reason: Conflict) => ({ eligible: false, reason });

it("refuses a review once its task was edited, even back to what was reviewed", () => {
  const review = publishing(taskEdited);
  const revertedAt43 = stamps(review, [["task", "t1"], 43n]);
  expect(reviewEligibility(review, command(review, stamps(review)))).toEqual(eligible);
  expect(reviewEligibility(review, command(review, revertedAt43))).toEqual(refused("edited"));
});

it.each<[string, readonly bigint[]]>([
  ["one stamp", [42n]],
  ["the first of two stamps", [42n, 41n]],
])("refuses a review of a task that was edited after it, as told by %s", (_, sequences) => {
  const review = publishing(taskEdited);
  const identities = review.protectedIdentities.flatMap(identity =>
    (identity[0] === "task" ? sequences : [41n]).map(sequence => [identity, sequence] as const),
  );
  expect(reviewEligibility(review, command(review, { identities, replacement: 0n }))).toEqual(refused("edited"));
});

it("allows the snapshot reviewed, and no newer one, after saves of something else", () => {
  const review = publishing(taskEdited);
  const present = command(review, stamps(review, [["task", "t8"], 42n], [["task", "t9"], 43n]));
  expect(reviewEligibility(review, present)).toEqual(eligible);
  expect(reviewEligibility(review, { ...present, candidate: "snapshot-43" })).toEqual(refused("candidate"));
});

it("refuses a review once a task that it read was edited, though the task's cases were not", () => {
  const ownerEdited = [["task", "t2"], 42n] as const;
  const caseOnly = publishing(caseEdited);
  const ownerRead = publishing(caseEdited, [["task", "t2"]]);
  expect(reviewEligibility(ownerRead, command(ownerRead, stamps(ownerRead, ownerEdited)))).toEqual(refused("edited"));
  expect(reviewEligibility(caseOnly, command(caseOnly, stamps(caseOnly, ownerEdited)))).toEqual(eligible);
});

it.each<[string, Identity]>([
  ["the first case of a changed task", ["case inventory", "t1"]],
  ["a new thing under a name that was read as absent", ["task name", "absent"]],
])("refuses a review after a save of %s", (_, touched) => {
  const review = publishing(taskEdited, [["task name", "absent"]]);
  expect(reviewEligibility(review, command(review, stamps(review, [touched, 42n])))).toEqual(refused("edited"));
});

it("refuses a review once the whole draft was replaced after it", () => {
  const review = publishing(taskEdited);
  const replacedAt = (replacement: bigint) => command(review, { ...stamps(review), replacement });
  expect(reviewEligibility(review, replacedAt(41n))).toEqual(eligible);
  expect(reviewEligibility(review, replacedAt(42n))).toEqual(refused("replaced"));
});

it("refuses to publish without a stamp for all that is protected", () => {
  const review = publishing(taskEdited, [["task name", "absent"]]);
  const all = stamps(review);
  const withoutLast = { ...all, identities: all.identities.slice(0, -1) };
  expect(reviewEligibility(review, command(review, withoutLast))).toEqual(refused("missing stamp"));
  const unrelated = [["task", "t9"], 41n] as const;
  const otherInstead = { ...all, identities: [...withoutLast.identities, unrelated] };
  expect(reviewEligibility(review, command(review, otherInstead))).toEqual(refused("missing stamp"));
  expect(reviewEligibility(review, command(review))).toEqual(refused("missing stamp"));
});

const publish = publishing(taskEdited);

it.each<[Conflict, Partial<Present>]>([
  ["actor", { actor: "actor-2" }],
  ["installation", { installation: "installation-2" }],
  ["restoreEpoch", { restoreEpoch: "epoch-2" }],
  ["live", { live: "activation-8" }],
  ["context", { context: "context-2" }],
  ["candidate", { candidate: "snapshot-43" }],
  ["expired", { now: expiresAt }],
])("refuses a command with the conflict %s", (reason, changed) => {
  expect(reviewEligibility(publish, { ...command(publish, stamps(publish)), ...changed })).toEqual(refused(reason));
  expect(reviewEligibility(rollingBack, { ...command(rollingBack), ...changed })).toEqual(refused(reason));
});

it("refuses a command for the other operation, whoever gives it", () => {
  expect(reviewEligibility(publish, { ...command(rollingBack), actor: "actor-2" })).toEqual(refused("operation"));
  expect(reviewEligibility(rollingBack, command(publish, stamps(publish)))).toEqual(refused("operation"));
});

it.each<[string, number, number]>([
  ["the present", Number.NaN, expiresAt],
  ["the expiry", expiresAt - 1, Number.NaN],
])("refuses a review when the time of %s is not a number", (_, now, until) => {
  const publishNow = { ...command(publish, stamps(publish)), now };
  const rollbackNow = { ...command(rollingBack), now };
  expect(reviewEligibility({ ...publish, expiresAt: until }, publishNow)).toEqual(refused("expired"));
  expect(reviewEligibility({ ...rollingBack, expiresAt: until }, rollbackNow)).toEqual(refused("expired"));
});

const [firstProof] = evidence.caseProofs;

it.each<[string, Conflict, Partial<typeof evidence>]>([
  ["incomplete validation", "validation", { validation: { ...subject, complete: false } }],
  [
    "validation of another candidate",
    "validation",
    { validation: { ...subject, candidate: "snapshot-40", complete: true } },
  ],
  ["validation in another context", "validation", { validation: { ...subject, context: "context-0", complete: true } }],
  [
    "cases proven for another candidate",
    "case proof",
    { caseProofs: evidence.caseProofs.map(proof => ({ ...proof, candidate: "snapshot-40" })) },
  ],
  ["one required case unproven", "case proof", { caseProofs: evidence.caseProofs.slice(0, 1) }],
  [
    "a case proven in another context",
    "case proof",
    {
      caseProofs: evidence.caseProofs.map(proof => (proof === firstProof ? { ...proof, context: "context-0" } : proof)),
    },
  ],
  ["a warning not acknowledged", "acknowledgement", { acknowledgements: [] }],
  [
    "a warning acknowledged for another candidate",
    "acknowledgement",
    { acknowledgements: [{ ...subject, id: "w1", candidate: "snapshot-40" }] },
  ],
  [
    "a warning acknowledged in another context",
    "acknowledgement",
    { acknowledgements: [{ ...subject, id: "w1", context: "context-0" }] },
  ],
])("refuses a review with %s", (_, reason, lacking) => {
  const lackingPublish = { ...publish, ...lacking };
  const lackingRollback = { ...rollingBack, ...lacking };
  expect(reviewEligibility(lackingPublish, command(publish, stamps(publish)))).toEqual(refused(reason));
  expect(reviewEligibility(lackingRollback, command(rollingBack))).toEqual(refused(reason));
});

it("allows a rollback whatever became of the draft, but not over another live activation", () => {
  const present = command(rollingBack, { identities: [[["task", "t1"], 99n]], replacement: 99n });
  expect(reviewEligibility(rollingBack, present)).toEqual(eligible);
  expect(reviewEligibility(rollingBack, command(rollingBack))).toEqual(eligible);
  expect(reviewEligibility(rollingBack, { ...present, live: "activation-8" })).toEqual(refused("live"));
});
