import { describe, expect, it, vi } from "vitest";

import type { Invocation, JsonObject } from "@quasit/core";

import { asAdmin, withPostgres } from "../../../../store-postgres/test/database.js";
import { fakeTimers, stateKey, triggerServer } from "../../support/trigger-workspace.js";

import { pollFiles } from "./lease-workspace.js";

/** One poll of the source: how many workflow runs had started when it began, and what its claim returned. */
interface Poll {
  readonly started: number;
  claimed?: unknown;
}

/**
 * The source claims, by key, the first of two items that nobody holds and delivers it, recording each poll in `polls`.
 * Each run of the workflow is held until shutdown cancels it, so every poll overlaps the runs before it. `free`
 * releases the keys it is given.
 */
function pollHandlers(polls: Poll[], started: () => number) {
  return {
    async source(_input: JsonObject, _signal: AbortSignal, invocation: Invocation) {
      const poll: Poll = { started: started() };
      polls.push(poll);
      const entries = ["item-1", "item-2"].map(key => ({ key }));
      const { claimed } = await invocation.call("claim", { entries, ttlSeconds: 3600, limit: 1 });
      poll.claimed = claimed;
      return { items: claimed ?? [] };
    },
    flow: (_input: JsonObject, signal: AbortSignal) =>
      new Promise<JsonObject>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(signal.reason as Error);
        });
      }),
    free: (input: JsonObject, _signal: AbortSignal, invocation: Invocation) => invocation.call("release", input),
  };
}

type Opened = Awaited<ReturnType<typeof triggerServer>>;

/**
 * Fire ticks until one polls, which it shows by storing the trigger's state. A tick that comes while the previous
 * poll's task is still stopping is skipped, and the next one is tried.
 */
async function tickAndPoll(t: Opened) {
  for (;;) {
    const stored = t.sets.length;
    const skipped = t.count("tick skipped");
    await vi.advanceTimersByTimeAsync(60_000);
    await t.until(() => t.sets.length > stored || t.count("tick skipped") > skipped);
    if (t.sets.length > stored) {
      return;
    }
  }
}

type Options = NonNullable<Parameters<typeof triggerServer>[1]>;

function pollCases(open: (options: Options) => Promise<Opened>) {
  it("never delivers an item that another poll claimed, starts no run for a poll that wins nothing, and delivers a released item again", async () => {
    fakeTimers();
    const polls: Poll[] = [];
    let started = 0;
    const t = await open({
      handlers: pollHandlers(polls, () => started),
      log: entry => {
        if (entry.msg === "run started") {
          started++;
        }
      },
    });
    await t.until(() => started === 1);
    await tickAndPoll(t);
    await t.until(() => started === 2);
    // Both items are held, so the third poll wins nothing. It is an empty poll: it stores no error and starts no run.
    await tickAndPoll(t);
    expect(await t.states.get(stateKey("flow#source"))).toEqual({ polledAt: Date.now() });
    // A tick polls only once the one before it has finished, so the fourth poll begins after the third started its run,
    // had it started one.
    await tickAndPoll(t);
    expect(started).toBe(2);
    expect(await t.server.engine.invoke("free", { keys: ["item-1"] })).toMatchObject({ output: {} });
    await tickAndPoll(t);
    await t.until(() => started === 3);
    expect(started).toBe(3);
    expect(polls).toEqual([
      { started: 0, claimed: ["item-1"] },
      { started: 1, claimed: ["item-2"] },
      { started: 2, claimed: [] },
      { started: 2, claimed: [] },
      { started: 2, claimed: ["item-1"] },
    ]);
    await t.until(() => t.calls("flow") === 3);
    expect(t.inputs.flow).toEqual([{ items: ["item-1"] }, { items: ["item-2"] }, { items: ["item-1"] }]);
  });
}

describe("a polled source that claims with leases in memory", () => {
  pollCases(options => triggerServer(pollFiles, options));
});

withPostgres("a polled source that claims with leases in Postgres", (url, database) => {
  pollCases(async options => {
    await asAdmin("DROP TABLE IF EXISTS quasit_leases", database);
    return triggerServer(pollFiles, { ...options, url: url() });
  });
});
