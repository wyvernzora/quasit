import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { asAdmin } from "../../support/store/admin.ts";
import { patience } from "../../support/durable/hosted.ts";
import { changesOf, ownedRun, waitingWith } from "../../support/durable/local-changes.ts";
import { reserve, written } from "../../support/durable/local-writes.ts";
import { holdLock } from "../../support/durable/lock.ts";

const lost = { name: "QuasitError", code: codes.lease_lost, message: "Leases were lost" };

const databaseNow = "(extract(epoch FROM clock_timestamp()) * 1000)::double precision";

/** Have the lease end at the database's present time. */
const expire = (database: string, key: string) =>
  asAdmin(`UPDATE quasit_lease_acquisitions SET expires_at = ${databaseNow} WHERE key = $1`, database, [key]);

async function storedLeases(database: string) {
  const query = 'SELECT key, id, expires_at AS "expiresAt" FROM quasit_lease_acquisitions ORDER BY key';
  return (await asAdmin(query, database)).rows as unknown[];
}

/** Wait until one lease has ended by the database's clock. */
const leaseEnd = (database: string) => {
  const ended = `SELECT FROM quasit_lease_acquisitions WHERE expires_at <= ${databaseNow}`;
  return expect.poll(async () => (await asAdmin(ended, database)).rowCount, patience).toBe(1);
};

/** The changes of the run, and those of a poll beside it. */
async function rivals() {
  const world = await ownedRun();
  const decision = {
    ...{ id: "rival", generation: "1", reservation: "a", origin: "request" as const },
    ...{ action: "poll", binding: "b", cursor: null },
  };
  await reserve(world.database, decision);
  return { ...world, run: changesOf(world, world.owner), rival: changesOf(world, { kind: "poll", ...decision }) };
}

it("a claim answers the values that it won in order, or else the keys, and keeps where each came first", async () => {
  const { database, run, rival } = await rivals();
  await rival.claim({ entries: [{ key: "held" }] });
  const entries = [
    ...[
      { key: "held", value: "held" },
      { key: "z", value: null },
      { key: "z", value: "again" },
    ],
    ...[{ key: "b" }, { key: "a", value: { n: 1 } }, { key: "past", value: 1 }],
  ];
  await expect(run.claim({ entries, limit: 0 })).resolves.toEqual({ claimed: [] });
  await expect(run.claim({ entries, limit: 3 })).resolves.toEqual({ claimed: [null, "b", { n: 1 }] });
  const id = expect.stringMatching(/^[0-9a-f-]{36}$/) as string;
  const expiresAt = expect.any(Number) as number;
  expect(run.held()).toEqual([
    { key: "z", id, expiresAt, position: 1 },
    { key: "b", id, expiresAt, position: 3 },
    { key: "a", id, expiresAt, position: 4 },
  ]);
  expect(new Set(run.held().map(lease => lease.id)).size).toBe(3);
  // Those that the run holds are not free for itself either.
  await expect(run.claim({ entries })).resolves.toEqual({ claimed: [1] });
  expect(run.held().at(-1)).toEqual({ key: "past", id, expiresAt, position: 5 });
  expect(await storedLeases(database)).toHaveLength(5);
});

it("a run whose lease went to another releases nothing of it, and changes nothing more", async () => {
  const { database, run, rival } = await rivals();
  await run.claim({ entries: [{ key: "one" }] });
  await expire(database, "one");
  await expect(rival.claim({ entries: [{ key: "one" }] })).resolves.toEqual({ claimed: ["one"] });
  const before = await written(database);
  await expect(run.release("one")).rejects.toMatchObject(lost);
  await expect(run.release("other")).rejects.toMatchObject(lost);
  await expect(run.set("one", 1)).rejects.toMatchObject(lost);
  await expect(run.delete("one")).rejects.toMatchObject(lost);
  await expect(run.claim({ entries: [{ key: "two" }] })).rejects.toMatchObject(lost);
  expect(await written(database)).toEqual(before);
  expect(await storedLeases(database)).toMatchObject([{ key: "one", id: rival.held()[0]?.id }]);
  await rival.set("one", 2);
  expect((await written(database)).at(-1)).toBe("notes one 2");
});

it("a lease that ends while a change waits for an entry stops the change", async () => {
  const { database, run } = await rivals();
  await run.set("one", 1);
  await run.claim({ entries: [{ key: "work" }], ttlSeconds: 2 });
  const before = await written(database);
  const unlock = await holdLock(database, "BEGIN; SELECT FROM quasit_kv FOR UPDATE");
  const refused = expect(run.set("one", 2)).rejects.toMatchObject(lost);
  await expect.poll(() => waitingWith(database, "INSERT INTO quasit_kv"), patience).toBe(1);
  await leaseEnd(database);
  await unlock();
  await refused;
  expect(await written(database)).toEqual(before);
});

it.each([
  { when: "ends after the check of a claim", ends: true, beside: [], claimed: [] },
  { when: "ends after the check of a claim", ends: true, beside: [{ key: "free", value: 7 }], claimed: [7] },
  { when: "goes on", ends: false, beside: [], claimed: [] },
  { when: "goes on", ends: false, beside: [{ key: "free", value: 7 }], claimed: [7] },
])("a key whose lease $when is not won again by its run, with $beside.length free beside it", async given => {
  const world = await ownedRun();
  let afterCheck = () => Promise.resolve();
  const run = changesOf(world, world.owner, async (text, query) => {
    const result = await query();
    if (text.includes("SELECT DISTINCT counted.key")) {
      await afterCheck();
    }
    return result;
  });
  await run.claim({ entries: [{ key: "work" }], ttlSeconds: given.ends ? 2 : 600 });
  const [first] = run.held();
  if (given.ends) {
    afterCheck = () => leaseEnd(world.database);
  }
  const answer = await run.claim({ entries: [{ key: "work" }, ...given.beside], limit: 1 });
  expect(answer).toEqual({ claimed: given.claimed });
  expect(run.held().filter(({ key }) => key === "work")).toEqual([first]);
  expect(run.held()).toHaveLength(1 + given.beside.length);
  const stored = (await storedLeases(world.database)) as { key: string }[];
  expect(stored.filter(({ key }) => key === "work")).toEqual([
    { key: "work", id: first?.id, expiresAt: first?.expiresAt },
  ]);
  const next = run.set("one", 1);
  await (given.ends ? expect(next).rejects.toMatchObject(lost) : expect(next).resolves.toEqual({}));
});

it("a release gives back the leases that it names, and no key that the run does not hold", async () => {
  const { database, run, rival } = await rivals();
  await rival.claim({ entries: [{ key: "theirs" }] });
  await run.claim({ entries: [{ key: "a" }, { key: "b" }, { key: "c" }] });
  await expect(run.release("a", "theirs", "unknown", "c")).resolves.toEqual({});
  expect(run.held().map(({ key }) => key)).toEqual(["b"]);
  expect(await storedLeases(database)).toMatchObject([{ key: "b" }, { key: "theirs" }]);
  await expect(rival.claim({ entries: [{ key: "a" }, { key: "b" }] })).resolves.toEqual({ claimed: ["a"] });
  await run.set("one", 1);
});

it("one of two claims of a key wins it, and two that lock each other's keys both end", async () => {
  const { database, run, rival } = await rivals();
  await run.claim({ entries: [{ key: "a" }] });
  await rival.claim({ entries: [{ key: "b" }] });
  const crossing = [
    run.claim({ entries: [{ key: "b" }, { key: "c" }] }),
    rival.claim({ entries: [{ key: "c" }, { key: "a" }] }),
  ];
  const won = (await Promise.all(crossing)).flatMap(({ claimed }) => claimed);
  expect(won).toEqual(["c"]);
  expect(await storedLeases(database)).toMatchObject([{ key: "a" }, { key: "b" }, { key: "c" }]);
});

it.each(["a\0b", "\ud800"])("a key that is not valid text is refused by its reader's name alone", async key => {
  const { run } = await rivals();
  const message = "A lease key is not valid text: it holds a NUL or an unpaired surrogate.";
  await expect(run.claim({ entries: [{ key }] })).rejects.toMatchObject({ name: "ToolError", message });
  await expect(run.release(key)).rejects.toMatchObject({ name: "ToolError", message });
  await expect(run.set(key, 1)).rejects.toMatchObject({
    name: "ToolError",
    message: "A key, prefix or after is not valid text: it holds a NUL or an unpaired surrogate.",
  });
  expect(run.held()).toEqual([]);
});
