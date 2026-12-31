import { expect, it } from "vitest";

import type { PreparationRequest } from "../../../../src/saved/prepare/outcome.js";
import { decisions } from "../../../support/durable/decisions.js";
import { createTasks } from "../../../support/durable/saves.js";
import {
  heldRunner,
  onlyResult,
  preparationWorkspace,
  productOf,
  runner,
  start,
} from "../../../support/saved/preparations.js";
import { id } from "../../../support/saved/saving.js";
import { withPostgres } from "../../../support/store/database.js";

/** What an attempt can come back with: a claim to return, a failure and a finish. */
const answers = [
  ["had tried nothing", () => ({ state: "busy" }) as const],
  ["reports a failure", () => ({ state: "unavailable", reason: "exited" }) as const],
  ["has a product", (request: PreparationRequest) => productOf(request)],
] as const;

const exhausted = { state: "unavailable", reason: "abandoned", isExhausted: true };
const waiting = { state: "unavailable", reason: "abandoned", retryAt: start + 61_000, isExhausted: false };
/** The row of a version whose first claim, made at the start, ran out. */
const failedOnce = { claimed: false, until: null, failures: 1, reason: "abandoned", retry: 61_000 };

withPostgres("a claim that ran out", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** A task that an attempt has claimed `at` a time, and holds until it is answered. */
  async function claimed({ failures, at }: { readonly failures: readonly number[]; readonly at: number }) {
    const workspace = await preparationWorkspace(url(), opening);
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const failing = workspace.coordinator(runner(() => ({ state: "unavailable", reason: "timeout" })).prepare);
    for (const now of failures) {
      await workspace.setClock(now);
      expect(onlyResult(await failing.prepare(asked))).toMatchObject({ reason: "timeout", isExhausted: false });
    }
    await workspace.setClock(at);
    const { prepare, begun, answer } = heldRunner();
    const late = workspace.coordinator(prepare).prepare(asked);
    const request = await begun(0);
    const working = runner();
    const coordinator = workspace.coordinator(working.prepare);
    return {
      workspace,
      late,
      request,
      answer,
      requests: working.requests,
      ask: async () => onlyResult(await coordinator.prepare(asked)),
      allowAgain: () => coordinator.allowAgain(asked.snapshotId, id(a?.taskId ?? "")),
    };
  }
  const claimedThird = () => claimed({ failures: [0, 1_000], at: 6_000 });

  it.each(answers)("stays the third failure when the clock goes back and its attempt %s", async (_, answerOf) => {
    const { workspace, late, request, answer, requests, ask, allowAgain } = await claimedThird();
    await workspace.setClock(66_000);
    expect(await ask()).toEqual(exhausted);
    const seen = await workspace.attempts();

    await workspace.setClock(30_000);
    answer(0, answerOf(request));
    expect(onlyResult(await late)).toEqual({ state: "stale" });
    expect(await ask()).toEqual(exhausted);
    expect(requests).toHaveLength(0);
    expect(seen).toEqual([{ claimed: false, until: null, failures: 3, reason: "abandoned", retry: null }]);
    expect(await workspace.attempts()).toEqual(seen);
    expect(await workspace.outcomes()).toEqual([]);

    expect(await allowAgain()).toBe(true);
    expect(await ask()).toMatchObject({ state: "prepared" });
  });

  it.each(answers)("is counted from its end when the first to see it is its attempt, which %s", async (_, answerOf) => {
    const { workspace, late, request, answer, ask } = await claimed({ failures: [], at: 0 });
    await workspace.setClock(60_500);
    answer(0, answerOf(request));
    expect(onlyResult(await late)).toEqual({ state: "stale" });
    expect(await workspace.attempts()).toEqual([failedOnce]);
    await workspace.setClock(30_000);
    expect(await ask()).toEqual(waiting);
    expect(await workspace.attempts()).toEqual([failedOnce]);
  });

  it("is one failure, however many ask", async () => {
    const { workspace, ask, allowAgain } = await claimed({ failures: [], at: 0 });
    await workspace.setClock(60_000);
    expect([await ask(), await ask(), await allowAgain()]).toEqual([waiting, waiting, false]);
    expect(await workspace.attempts()).toEqual([failedOnce]);
  });

  it("is allowed again when it was the third, also if nobody has asked since", async () => {
    const { workspace, ask, allowAgain } = await claimedThird();
    await workspace.setClock(66_000);
    expect(await allowAgain()).toBe(true);
    expect(await workspace.attempts()).toEqual([]);
    expect(await ask()).toMatchObject({ state: "prepared" });
  });
});
