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
import { withPostgres } from "../../../support/store/database.js";

/** What an attempt can come back with: a claim to return, a failure and a finish. */
const answers = [
  ["had tried nothing", () => ({ state: "busy" }) as const],
  ["reports a failure", () => ({ state: "unavailable", reason: "exited" }) as const],
  ["has a product", (request: PreparationRequest) => productOf(request)],
] as const;

const waiting = { state: "unavailable", reason: "abandoned", retryAt: start + 61_000 };
/** The row of a version whose first claim, made at the start, ran out. */
const failedOnce = { claimed: false, until: null, failures: 1, reason: "abandoned", retry: 61_000 };

withPostgres("a claim that ran out", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** A task that an attempt has claimed at the start, and holds until it is answered. */
  async function claimed() {
    const workspace = await preparationWorkspace(url(), opening);
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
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
    };
  }

  it.each(answers)("stays a failure when the clock goes back and its attempt %s", async (_, answerOf) => {
    const { workspace, late, request, answer, requests, ask } = await claimed();
    await workspace.setClock(60_000);
    expect(await ask()).toEqual(waiting);

    await workspace.setClock(30_000);
    answer(0, answerOf(request));
    expect(onlyResult(await late)).toEqual({ state: "stale" });
    expect(await ask()).toEqual(waiting);
    expect(requests).toHaveLength(0);
    expect(await workspace.attempts()).toEqual([failedOnce]);
    expect(await workspace.outcomes()).toEqual([]);

    await workspace.setClock(61_000);
    expect(await ask()).toMatchObject({ state: "prepared" });
  });

  it.each(answers)("is counted from its end when the first to see it is its attempt, which %s", async (_, answerOf) => {
    const { workspace, late, request, answer, ask } = await claimed();
    await workspace.setClock(60_500);
    answer(0, answerOf(request));
    expect(onlyResult(await late)).toEqual({ state: "stale" });
    expect(await workspace.attempts()).toEqual([failedOnce]);
    await workspace.setClock(30_000);
    expect(await ask()).toEqual(waiting);
    expect(await workspace.attempts()).toEqual([failedOnce]);
  });

  it("is one failure, however many ask", async () => {
    const { workspace, ask } = await claimed();
    await workspace.setClock(60_000);
    expect([await ask(), await ask()]).toEqual([waiting, waiting]);
    expect(await workspace.attempts()).toEqual([failedOnce]);
  });
});
