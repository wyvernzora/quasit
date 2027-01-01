import { randomUUID } from "node:crypto";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, vi } from "vitest";

import { evaluateRun, type Journal, type Json, type JournalStep, limitsFor } from "@quasit/core";

import { stepNames } from "../../../dist/durable/step-name.js";
import { asAdmin } from "../../support/store/admin.ts";
import { builtRing } from "../../support/durable/built-ring.ts";
import { openFrame } from "../../../dist/durable/frames/seal.js";
import { savedBody } from "../../support/durable/forged.ts";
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
    record: async (_position, _name, step, write) => {
      steps.push(step);
      return { ...(await write(0)), at: 0 };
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
    ...[
      "open 0",
      "enter 0",
      "open 0/0",
      "result 0/0",
      "open 0/1",
      "enter 0/1",
      "open 0/1/0",
      "result 0/1/0",
      "close 0/1",
    ],
    ...["open 0/2", "result 0/2", "close 0"],
  ]);

  await withJournal(id, async recorded => {
    expect(await evaluateRun(host, run, recorded).result).toEqual(output);
  });
  const nameOf = stepNames({ keys: builtRing, keyId: "fake", lineage: id, maxBytes: 100_000 });
  const names = ["5:discovery", ...steps.map(step => nameOf({ epoch: 5, ...step }))];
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
    [0, "5:discovery"],
    [1, "outer"],
  ]);
  expect(await storedSteps(database, other)).toEqual([[0, "5:discovery"]]);
});

durableTest("a step says when it was issued by the clock of its journal, however late it is written", async () => {
  const id = randomUUID();
  let now = 5_000;
  const record = async (journal: Journal) => {
    now = 6_000;
    const write = () => {
      now = 9_000;
      return Promise.resolve({ name: "a", driver: "host", input: {} });
    };
    const body = await journal.record(0, journal.name(step), step, write);
    expect(body).toEqual({ name: "a", driver: "host", input: {}, at: 6_000 });
  };
  await withJournal(id, record, () => now);
  const discovery = await savedBody({ id, step: 0, head: { kind: "discovery", path: "0" } });
  expect(discovery).toEqual({ at: 5_000, listing: [] });
});

durableTest.for([
  { what: "a task", subject: { target: "a" }, error: "timeout", mark: { timeRefusal: true } },
  { what: "a tool", subject: { target: "a", leaf: true }, error: "timeout", mark: { timeRefusal: true } },
  { what: "a task", subject: { target: "a" }, error: "limit", mark: {} },
] as const)("the open of $what refused as $error is saved with $mark, which core is not told", async given => {
  const { subject, error, mark } = given;
  const id = randomUUID();
  const refusal = { error, message: "refused", chargedBytes: 0 };
  const refused = { protocol: 1, path: "0/0", kind: "open", subject: { ...subject, refusal } } as const;
  const body = { name: "a", driver: "host" };
  await withJournal(
    id,
    async journal => {
      const write = () => Promise.resolve(body);
      expect(await journal.record(0, journal.name(refused), refused, write)).toEqual({ ...body, at: 5 });
    },
    () => 5,
  );
  const saved = await savedBody({ id, step: 1, head: { kind: "open", path: "0/0" } });
  expect(saved).toEqual({ ...body, at: 5, ...mark });
});

durableTest("a saved step opens only under its own number and name", async ({ durable: { database } }) => {
  const id = randomUUID();
  await withJournal(id, async journal => {
    const write = () => Promise.resolve({ name: "a", driver: "host", input: {} });
    await journal.record(0, journal.name(step), step, write);
  });
  const operation = { position: 1, name: String((await storedSteps(database, id))[1]?.[1]) };
  const [, saved] = (await DBOS.listWorkflowSteps(id)) ?? [];
  const sealing = { keys: builtRing, lineage: id, maxBytes: 100_000 };
  const openAs = (own?: typeof operation) =>
    openFrame(saved?.output, { kind: "open", path: "0", ...(own && { operation: own }) }, sealing);
  await expect(openAs(operation)).resolves.toMatchObject({ name: "a" });
  for (const other of [undefined, { ...operation, position: 2 }, { ...operation, name: "5:discovery" }]) {
    await expect(openAs(other)).rejects.toThrow("record_unreadable");
  }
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
