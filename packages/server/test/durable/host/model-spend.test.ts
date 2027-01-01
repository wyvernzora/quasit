import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { allowanceFor, readModelGrants } from "../../../dist/durable/admission/model-grants.js";
import { type ChangeOwner, OwnerLostError } from "../../../dist/durable/changes/owner.js";
import { chargeRequest, RepeatedAttemptError } from "../../../dist/durable/host/model-spend.js";
import type { SpendLimits } from "../../../dist/store/spend/reserve.js";
import { spendSchema } from "../../../dist/store/spend/schema.js";
import { patience } from "../../support/durable/hosted.ts";
import { type OwnedRun, ownedRun, waitingWith } from "../../support/durable/local-changes.ts";
import { changeHost, reserve, type Send } from "../../support/durable/local-writes.ts";
import { cancel, decisionOf, holdingCommits, pollOf } from "../../support/durable/owners.ts";
import { asAdmin } from "../../support/store/admin.ts";

const request = { task: "jobs/root", revision: "r1", provider: "fake", model: "small" };
const granting = (maxRequests: number) =>
  allowanceFor(readModelGrants([{ ...request, maxRequests, maxTokens: 100 }], maxima), request);
const maxima = { maxModelRequests: 10, maxTokens: 100 };

/** The requests of one owner, with the real rows of a run and with the host's stand-in for those of polls. */
function spendOf({ database, pool }: OwnedRun, owner: ChangeOwner, send?: Send) {
  const host = { ...changeHost(database, pool, send), db: pool };
  const standing = { signal: new AbortController().signal, refuse: () => undefined };
  return (
    attempt: number,
    allowance: ReturnType<typeof granting>,
    given: { path?: string; boundTokens?: number | undefined } = {},
  ) => chargeRequest(host, { owner, path: "0", attempt, ...allowance, ...standing, ...given });
}

async function spendingRun() {
  const world = await ownedRun();
  await asAdmin(spendSchema, world.database);
  return world;
}

/** What is charged to the runs or to the polls: the tokens of each request, or null while nobody told them. */
async function charged(database: string, kind: ChangeOwner["kind"]) {
  const query =
    "SELECT used_tokens::int AS used FROM quasit_model_spend WHERE execution_kind = $1 ORDER BY path, attempt";
  return ((await asAdmin(query, database, [kind])).rows as { used: number | null }[]).map(({ used }) => used);
}

it("a run and a poll of one ID are charged apart, each attempt once, and none after a stop", async () => {
  const world = await spendingRun();
  const { database, owner } = world;
  const decision = decisionOf(owner.id);
  await reserve(database, decision);
  const stop = {
    run: () => asAdmin(cancel, database, [owner.id]),
    poll: () => asAdmin("UPDATE reservation SET stopped = true", database),
  };
  for (const execution of [owner, pollOf(decision)]) {
    const charge = spendOf(world, execution);
    const settle = await charge(0, granting(2));
    await expect(charge(0, granting(2))).rejects.toThrow(RepeatedAttemptError);
    await expect(settle(40)).resolves.toEqual({ outcome: "settled" });
    await expect(settle(40)).resolves.toEqual({ outcome: "existing" });
    await expect(settle(41)).rejects.toThrow("already settled with another usage");
    await expect(charge(0, granting(2))).rejects.toThrow(RepeatedAttemptError);

    // A retry at the same place is a request of its own.
    const settleLate = await charge(1, granting(2));
    await expect(charge(0, granting(2), { path: "0/1" })).rejects.toMatchObject({ code: codes.limit });
    await stop[execution.kind]();
    await expect(charge(2, granting(9))).rejects.toThrow(OwnerLostError);
    await expect(settleLate(7)).resolves.toEqual({ outcome: "settled" });
    expect(await charged(database, execution.kind)).toEqual([40, 7]);
  }
});

it("of two requests that ask at once for the last one that a run may make, one is charged", async () => {
  const world = await spendingRun();
  const { database, owner } = world;
  const commits = holdingCommits();
  const first = spendOf(world, owner, commits.send)(0, granting(1));
  await expect.poll(commits.come, patience).toBe(1);
  const second = Promise.allSettled([spendOf(world, owner)(0, granting(1), { path: "0/1" })]);
  await expect.poll(() => waitingWith(database, "SELECT FROM dbos.workflow_status"), patience).toBe(1);
  commits.open();
  await first;
  expect(await second).toMatchObject([{ status: "rejected", reason: { code: codes.limit } }]);
  expect(await charged(database, "run")).toEqual([null]);
});

interface Asked {
  readonly boundTokens?: number;
  readonly used?: number;
}

/** What is asked for before anything is told of its use, and then what becomes of one request more. */
const cases: [string, SpendLimits["tokenCeiling"], Asked[], Asked, string][] = [
  ["those under way can pass a soft ceiling", "soft", [{ used: 60 }, { used: 60 }], {}, codes.limit],
  ["a use that is not told is one request", "soft", [{}], {}, "charged"],
  ["a use that is not told holds its bound", "hard", [{ boundTokens: 60 }], { boundTokens: 41 }, codes.limit],
  ["a use leaves the rest of its bound", "hard", [{ boundTokens: 60, used: 59 }], { boundTokens: 41 }, "charged"],
  ["a hard ceiling needs a proven bound", "hard", [], {}, codes.unavailable],
];

it("the tokens of a run stay charged to its grant until their use is told", async () => {
  const world = await spendingRun();
  const charge = spendOf(world, world.owner);
  for (const [what, tokenCeiling, before, { boundTokens }, end] of cases) {
    const { grant, limits } = granting(9);
    const allowance = { grant: { ...grant, task: what }, limits: { ...limits, tokenCeiling } };
    const charges = await Promise.all(
      before.map(async (asked, attempt) => ({
        settle: await charge(attempt, allowance, { path: what, boundTokens: asked.boundTokens }),
        used: asked.used,
      })),
    );
    for (const { settle, used } of charges) {
      if (used !== undefined) {
        await settle(used);
      }
    }
    const next = charge(before.length, allowance, { path: what, boundTokens }).then(
      () => "charged",
      (error: unknown) => (error as { code?: string }).code,
    );
    await expect(next, what).resolves.toBe(end);
  }
});
