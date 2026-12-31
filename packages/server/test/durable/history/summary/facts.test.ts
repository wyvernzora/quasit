import { setImmediate } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { reconcileCancellation } from "../../../../dist/durable/cancellation/reconcile.js";
import { readRunPage } from "../../../../dist/durable/history/metadata.js";
import { type FactSources, readFacts, type RunSources } from "../../../../dist/durable/history/summary/facts.js";
import { classifiedRun } from "../../../../dist/durable/history/summary/run.js";
import { postgresInterruptionStore } from "../../../../dist/store/interruptions/store.js";
import { ask, claim, decidingHost, storedIntent, unhurried } from "../../../support/durable/cancelling.ts";
import { type ClassifiedWorld, classifiedWorld, recordedSources } from "../../../support/durable/classified.ts";
import { asAdmin } from "../../../support/store/database.js";

import { metadata } from "./runs.js";

const at = 1_700_000_000_000;

async function classified(sources: RunSources) {
  const { runs } = await readRunPage(sources, { limit: 10 });
  const facts = await readFacts(sources, runs);
  return new Map(runs.map(run => [run.id, classifiedRun(run, facts)]));
}

const only = async (world: ClassifiedWorld) => (await classified(recordedSources(world).sources)).get("one");

const decide = (world: ClassifiedWorld) => reconcileCancellation(decidingHost(world), "one", unhurried());

const stoppedByUnknown = { rawStatus: "CANCELLED", status: "failed", cause: "stopped_unknown" };

/** A run under way that is asked to be cancelled. */
async function asked() {
  const world = await classifiedWorld();
  await world.begin("one");
  await ask(world, "one");
  return world;
}

it("shows a run as cancelled only once that is committed with the operator's request", async () => {
  const world = await asked();
  await world.change("one", `created_at = ${String(at)}`);
  const going = { id: "one", rawStatus: "PENDING", status: "running", createdAt: at };
  expect(await only(world)).toEqual(going);
  const table = "ALTER TABLE quasit_run_cancellation";
  await asAdmin(`${table} ADD CONSTRAINT refusal CHECK (resolution <> 'confirmed')`, world.database);
  await expect(decide(world)).rejects.toThrow("Database request failed");
  expect(await only(world)).toEqual(going);
  await asAdmin(`${table} DROP CONSTRAINT refusal`, world.database);
  await decide(world);
  // Nothing in it says that what the run was doing has stopped, or names who asked.
  const completedAt = expect.any(Number) as number;
  expect(await only(world)).toEqual({ ...going, rawStatus: "CANCELLED", status: "cancelled", completedAt });
});

it("keeps the success of a run that ended before its cancellation was decided", async () => {
  const world = await asked();
  await world.library.recordWorkflowOutput("one", { output: '"done"' } as never, claim);
  expect(await only(world)).toMatchObject({ status: "succeeded" });
  expect(await decide(world)).toMatchObject({ resolution: "lost" });
  expect(await only(world)).toMatchObject({ rawStatus: "SUCCESS", status: "succeeded" });
});

it("does not take a request that is pending or lost for why a run was cancelled", async () => {
  const world = await asked();
  await world.library.cancelWorkflows(["one"]);
  expect(await storedIntent(world.database, "one")).toMatchObject({ resolution: null });
  expect(await only(world)).toMatchObject(stoppedByUnknown);
  expect(await decide(world)).toMatchObject({ resolution: "lost" });
  expect(await only(world)).toMatchObject(stoppedByUnknown);
});

it("does not say that a deadline ended a run that was cancelled after it", async () => {
  const world = await classifiedWorld();
  await world.begin("one");
  await world.change("one", "workflow_timeout_ms = 1, workflow_deadline_epoch_ms = created_at + 1");
  await world.library.cancelWorkflows(["one"]);
  expect(await only(world)).toMatchObject(stoppedByUnknown);
});

it("joins what is recorded of each run by its own ID, in one read of each source", async () => {
  const world = await classifiedWorld();
  const statuses = { pending: "PENDING", error: "ERROR", exhausted: "MAX_RECOVERY_ATTEMPTS_EXCEEDED" };
  for (const [name, status] of Object.entries(statuses)) {
    await world.storeAll({ [name]: { at, status }, [`${name} marked`]: { at, status } });
    await world.mark(`${name} marked`);
  }
  await world.storeAll({ skipped: { at }, real: { at } });
  const { sources, statements, skipsAsked } = recordedSources(world, {
    "not asked": "foreign",
    skipped: "still running",
  });
  const runs = await classified(sources);
  expect(Object.fromEntries([...runs].map(([id, { status, skipReason }]) => [id, skipReason ?? status]))).toEqual({
    pending: "running",
    "pending marked": "stopping",
    error: "failed",
    "error marked": "interrupted",
    exhausted: "failed",
    "exhausted marked": "interrupted",
    skipped: "still running",
    real: "succeeded",
  });
  expect(JSON.stringify([...runs])).not.toMatch(/not asked|foreign/);
  expect(statements).toHaveLength(2);
  expect(skipsAsked).toEqual([[...runs.keys()]]);
});

it.each(["the marks", "the requests", "the skips"])(
  "fails as unavailable, without what the source said, when %s cannot be read",
  async lost => {
    const world = await classifiedWorld();
    await world.storeAll({ one: { at } });
    const { sources } = recordedSources(world);
    const refuse = () => Promise.reject(new Error("refused by 10.0.0.1"));
    const replaced: Record<string, Partial<RunSources>> = {
      "the marks": { interruptions: postgresInterruptionStore({ query: refuse }) },
      "the requests": { db: { query: refuse } },
      "the skips": { skips: { readMany: refuse } },
    };
    const failed = classified({ ...sources, ...replaced[lost] });
    await expect(failed).rejects.toMatchObject({ code: "unavailable", message: "Database request failed" });
  },
);

it("fails as unavailable, with no rejection left over, when a source throws at once beside one that rejects", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  onTestFinished(() => {
    process.off("unhandledRejection", unhandled);
  });
  const refusal = new Error("refused by 10.0.0.1");
  const sources: FactSources = {
    db: { query: () => Promise.reject(refusal) },
    skips: {
      readMany: () => {
        throw refusal;
      },
    },
  };
  const failed = await readFacts(sources, [metadata("one")]).catch((error: unknown) => error);
  await setImmediate();
  expect.soft(unhandled).not.toHaveBeenCalled();
  expect(failed).toMatchObject({ code: "unavailable", message: "Database request failed" });
});

it("asks nothing of a source for no run", async () => {
  const { sources, statements, skipsAsked } = recordedSources(await classifiedWorld());
  expect(await classified(sources)).toEqual(new Map());
  expect({ statements, skipsAsked }).toEqual({ statements: [], skipsAsked: [] });
});
