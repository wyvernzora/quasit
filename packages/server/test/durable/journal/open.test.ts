import { randomUUID } from "node:crypto";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, vi } from "vitest";

import { evaluateRun, type Journal, type Json, type JournalStep, limitsFor } from "@quasit/core";

import { stepNames } from "../../../dist/durable/step-name.js";
import { asAdmin } from "../../support/store/admin.ts";
import { builtRing } from "../../support/durable/built-ring.ts";
import { storedSteps } from "../../support/durable/recorded.ts";
import { withJournal } from "../../support/durable/recording.ts";
import { durableTest } from "../../support/durable/test.ts";
import { prepared } from "../../support/durable/world.ts";

/** A journal that keeps the steps it is given, in order, and saves none. */
function steppedJournal() {
  const steps: JournalStep[] = [];
  const journal: Journal = {
    saved: new Map(),
    name: step => JSON.stringify(step),
    record: (_position, _name, step, write) => {
      steps.push(step);
      return write();
    },
  };
  return { steps, journal };
}

durableTest("a run's steps are its discovery and then core's, in core's order", async ({ durable: { database } }) => {
  const id = randomUUID();
  const run = { task: "root", input: { text: "a", zero: -0 } };
  const limits = limitsFor();
  const { tasks, hostOf } = await prepared(database, id, { ...run, limits }).load();
  const host = { ...hostOf(), tasks, limits };
  const { steps, journal } = steppedJournal();
  const output = await evaluateRun(host, run, journal).result;
  expect(steps.map(({ kind, path }) => `${kind} ${path}`)).toEqual([
    ...["open 0", "open 0/0", "result 0/0", "open 0/1", "open 0/1/0", "result 0/1/0", "close 0/1"],
    ...["open 0/2", "result 0/2", "close 0"],
  ]);

  await withJournal(id, async recorded => {
    expect(await evaluateRun(host, run, recorded).result).toEqual(output);
  });
  const nameOf = stepNames({ keys: builtRing, keyId: "fake", lineage: id, maxBytes: 100_000 });
  const names = ["2:discovery", ...steps.map(step => nameOf({ epoch: 2, ...step }))];
  expect(await storedSteps(database, id)).toEqual(names.map((name, step) => [step, name]));
});

const step = { protocol: 1, path: "0", kind: "open", subject: { target: "a", input: {} } } as const;

durableTest("a journal records nothing outside its own run", async ({ durable: { database } }) => {
  const id = randomUUID();
  const other = randomUUID();
  const write = vi.fn(() => Promise.resolve({ name: "a", driver: "host", input: {} }));
  const lent = Promise.withResolvers<Journal>();
  const { promise: used, resolve: end } = Promise.withResolvers<undefined>();
  const run = withJournal(id, async journal => {
    const inStep = () => journal.record(0, "in a step", step, write).then(() => "recorded", String);
    lent.resolve(journal);
    await used;
    expect(await DBOS.runStep(inStep, { name: "outer" })).toContain("only by its own run");
  });
  const journal = await lent.promise;
  await expect(journal.record(0, "outside", step, write)).rejects.toThrow("only by its own run");
  await withJournal(other, async () => {
    await expect(journal.record(0, "in another run", step, write)).rejects.toThrow("only by its own run");
  });
  end(undefined);
  await run;
  expect(write).not.toHaveBeenCalled();
  expect(await storedSteps(database, id)).toEqual([
    [0, "2:discovery"],
    [1, "outer"],
  ]);
  expect(await storedSteps(database, other)).toEqual([[0, "2:discovery"]]);
});

durableTest("a record says when its call was issued, however late it is written", async () => {
  await withJournal(randomUUID(), async journal => {
    const before = Date.now();
    const write = async () => {
      await new Promise(resolve => setTimeout(resolve, 1000));
      return { name: "a", driver: "host", input: {} };
    };
    const body = await journal.record(0, journal.name(step), step, write);
    expect((body as { at?: number }).at).toBeLessThan(before + 500);
    expect(body).toMatchObject({ name: "a", driver: "host", input: {} });
  });
});

durableTest("a record that cannot be sealed fails with nothing but its code", async () => {
  let nested: Json = [];
  for (let depth = 1; depth < 1000; depth += 1) {
    nested = [nested];
  }
  const write = () => Promise.resolve({ name: "a", driver: "host", input: { nested } });
  await withJournal(randomUUID(), async journal => {
    const failed = journal.record(0, journal.name(step), step, write);
    await expect(failed).rejects.toMatchObject({ name: "SafeFailure", message: "record_invalid" });
  });
});

durableTest("a write that fails tells the library nothing but a code", async ({ durable: { database } }) => {
  const id = randomUUID();
  await withJournal(id, async journal => {
    const write = () => Promise.reject(new Error("sentinel"));
    const failed = journal.record(0, journal.name(step), step, write);
    await expect(failed).rejects.toMatchObject({ name: "SafeFailure", message: "internal" });
  });
  const stored = await asAdmin("SELECT error FROM dbos.operation_outputs WHERE workflow_uuid = $1", database, [id]);
  expect(JSON.stringify(stored.rows)).toContain("internal");
  expect(JSON.stringify(stored.rows)).not.toContain("sentinel");
});
