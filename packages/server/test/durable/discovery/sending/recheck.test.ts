import { setTimeout } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { ToolError } from "@quasit/core";

import { CancellationRequestedError } from "../../../../dist/durable/cancellation/requested.js";
import { type ChangeOwner, OwnerLostError } from "../../../../dist/durable/changes/owner.js";
import {
  type Checking,
  checkSource,
  FailedCheckError,
  recheckCall,
} from "../../../../dist/durable/discovery/sending/recheck.js";
import { runClock } from "../../../../dist/durable/host/clock.js";
import { asAdmin } from "../../../support/store/admin.ts";
import { ask } from "../../../support/durable/cancelling.ts";
import { toolOf } from "../../../support/durable/graph.ts";
import { patience } from "../../../support/durable/hosted.ts";
import { changesOf, type OwnedRun, ownedRun, waitingWith } from "../../../support/durable/local-changes.ts";
import { reserve, revoke, type Send } from "../../../support/durable/local-writes.ts";
import { holdLock } from "../../../support/durable/lock.ts";
import {
  cancel,
  checkingOf,
  decisionOf,
  expire,
  goingOn,
  runsTime,
  soon,
  takeOver,
  tool,
} from "../../../support/durable/sending.ts";
import { openTransactions } from "../../../support/durable/sessions.ts";

const refusal = new ToolError("Tool unavailable or no longer permitted");
const lost = { name: "QuasitError", code: "lease_lost", message: "Leases were lost" };

const lockPermission = "BEGIN; SELECT FROM permission FOR UPDATE";

it("a call that still holds all it needs passes, changes nothing and leaves no transaction open", async () => {
  const world = await ownedRun();
  const { checking, changes } = checkingOf(world);
  await changes.claim({ entries: [{ key: "one" }] });
  const leases = "SELECT * FROM quasit_lease_acquisitions";
  const { rows } = await asAdmin(leases, world.database);
  const { areLeasesHeld } = await recheckCall(checking, tool);
  expect(areLeasesHeld()).toBe(true);
  expect(await openTransactions(world.database)).toBe(0);
  expect((await asAdmin(leases, world.database)).rows).toEqual(rows);
});

it.each([
  { what: "another execution takes its run", change: takeOver, error: OwnerLostError },
  { what: "its run is cancelled", change: cancel, error: OwnerLostError },
  {
    what: "somebody asks to cancel its run",
    change: (_: string, id: string, world: OwnedRun) => ask(world, id),
    error: CancellationRequestedError,
  },
])("a call that is checked while $what is refused, and never as the new owner", async ({ change, error }) => {
  const world = await ownedRun();
  const { database, owner } = world;
  const unlock = await holdLock(database, lockPermission);
  const refused = expect(recheckCall(checkingOf(world).checking, tool)).rejects.toThrow(error);
  await expect.poll(() => waitingWith(database, "SELECT $1 <> ALL"), patience).toBe(1);
  await change(database, owner.id, world);
  await unlock();
  await refused;
  await expect(recheckCall(checkingOf(world).checking, tool)).rejects.toThrow(error);
});

it("a run and a poll of one ID each pass only as what they are, and a poll only as the one that won", async () => {
  const world = await ownedRun();
  const { database, owner } = world;
  const decision = decisionOf(owner.id);
  const winning: ChangeOwner = { kind: "poll", ...decision };
  const check = (as: ChangeOwner) => recheckCall(checkingOf(world, { owner: as }).checking, tool);
  // The run is there, and no poll of its ID.
  await expect(check(winning)).rejects.toThrow(OwnerLostError);
  await reserve(database, decision);
  const others: ChangeOwner[] = [
    { ...winning, generation: "8" },
    { ...winning, generation: owner.claim },
    { ...winning, cursor: "at 2" },
    { ...owner, claim: decision.generation },
  ];
  for (const other of others) {
    await expect(check(other), JSON.stringify(other)).rejects.toThrow(OwnerLostError);
  }
  await expect(check(winning)).resolves.toBeDefined();
  await expect(check(owner)).resolves.toBeDefined();
  await asAdmin("UPDATE reservation SET stopped = true", database);
  await expect(check(winning)).rejects.toThrow(OwnerLostError);
  await expect(check(owner)).resolves.toBeDefined();
});

it.each(["ended", "went to another"])("a call is refused once any lease of its run %s", async what => {
  const world = await ownedRun();
  const { checking, changes } = checkingOf(world);
  await changes.claim({ entries: [{ key: "unrelated" }, { key: "work" }] });
  await expect(recheckCall(checking, tool)).resolves.toBeDefined();
  await expire(world.database, "unrelated");
  if (what === "went to another") {
    await changesOf(world, world.owner).claim({ entries: [{ key: "unrelated" }] });
  }
  await expect(recheckCall(checking, tool)).rejects.toMatchObject(lost);
});

it("a call of a tool whose description alone is another passes", async () => {
  const reworded = { ...tool, contract: { ...tool.contract, description: "new" } };
  await expect(recheckCall(checkingOf(await ownedRun()).checking, reworded)).resolves.toBeDefined();
});

it("a check says that the leases are held for no longer than the first of them is", async () => {
  onTestFinished(runsTime.reset);
  const world = await ownedRun();
  const { checking, changes } = checkingOf(world);
  await changes.claim({ entries: [{ key: "long" }] });
  await changes.claim({ entries: [{ key: "short" }], ttlSeconds: 100 });
  const { areLeasesHeld } = await recheckCall(checking, tool);
  runsTime.block(60_000);
  expect(areLeasesHeld()).toBe(true);
  runsTime.block(40_000);
  expect(areLeasesHeld()).toBe(false);
});

const asksTime = (text: string) => text.endsWith("SELECT now FROM clock");

it("a lease is never said to be held once it has ended, by however little", async () => {
  const world = await ownedRun();
  let monotonicMs = 0.2;
  const time = { ...runsTime.source, now: () => 0, monotonic: () => monotonicMs };
  const clock = runClock({ claimedAt: 0, capAt: 600_000 }, { hostMs: 600_000, rootTaskMs: 600_000 }, time);
  const send: Send = async (text, query) => {
    const answer = await query();
    const [lease] = changes.held();
    return lease && asksTime(text) ? { ...answer, rows: [{ now: lease.expiresAt - 10.5 }] } : answer;
  };
  const { checking, changes } = checkingOf(world, { stops: goingOn({ clock }) }, send);
  await changes.claim({ entries: [{ key: "one" }] });
  const { areLeasesHeld } = await recheckCall(checking, tool);
  monotonicMs = 9.9;
  expect(areLeasesHeld()).toBe(true);
  // 0.2 ms after the lease ended, though only 10 whole milliseconds have begun since.
  monotonicMs = 10.9;
  expect(areLeasesHeld()).toBe(false);
});

it.each([
  { ms: 999, checks: 1 },
  { ms: 1_000, checks: 2 },
])("a check whose commit took $ms ms to be confirmed is made $checks times", async ({ ms, checks }) => {
  const world = await ownedRun();
  let monotonicMs = 0;
  const time = { ...runsTime.source, now: () => 0, monotonic: () => monotonicMs };
  const clock = runClock({ claimedAt: 0, capAt: 600_000 }, { hostMs: 600_000, rootTaskMs: 600_000 }, time);
  let commits = 0;
  const send: Send = async (text, query) => {
    // What passes before the commit is sent does not count, and what its answer takes does.
    monotonicMs += text !== "COMMIT" ? 5_000 : ++commits === 1 ? ms : 0;
    return query();
  };
  const checked = await recheckCall(checkingOf(world, { stops: goingOn({ clock }) }, send).checking, tool);
  expect(commits).toBe(checks);
  expect(checked.isFresh()).toBe(true);
  monotonicMs += ms === 999 ? 1 : 1_000;
  expect(checked.isFresh()).toBe(false);
});

it("a source may be asked while one of the bindings that lead to it is granted, and no longer", async () => {
  const world = await ownedRun();
  const { checking } = checkingOf(world);
  const edges = ["read", "send"].map(alias => ({ ...checking.edge, binding: { alias, target: "desk/send" } }));
  await revoke(world.database, "read");
  await expect(checkSource({ ...checking, edges })).resolves.toBeDefined();
  await revoke(world.database, "send");
  await expect(checkSource({ ...checking, edges })).rejects.toStrictEqual(refusal);
  await expect(recheckCall(checking, tool)).rejects.toStrictEqual(refusal);
});

it("the time that the database takes to tell its own is taken off the leases", async () => {
  onTestFinished(runsTime.reset);
  const world = await ownedRun();
  const send: Send = async (text, query) => {
    const answer = await query();
    if (asksTime(text)) {
      runsTime.block(100_000);
    }
    return answer;
  };
  const { checking, changes } = checkingOf(world, {}, send);
  await changes.claim({ entries: [{ key: "short" }], ttlSeconds: 100 });
  const { areLeasesHeld } = await recheckCall(checking, tool);
  expect(areLeasesHeld()).toBe(false);
});

it("a check locks nothing else while it waits for a lease, as a change does", async () => {
  const world = await ownedRun();
  const { checking, changes } = checkingOf(world);
  await changes.claim({ entries: [{ key: "one" }] });
  const unlock = await holdLock(world.database, "BEGIN; SELECT FROM quasit_lease_acquisitions FOR UPDATE");
  const checked = recheckCall(checking, tool);
  await expect.poll(() => waitingWith(world.database, "INSERT INTO quasit_lease_acquisitions"), patience).toBe(1);
  const free = "SELECT FROM permission FOR UPDATE SKIP LOCKED";
  const { rowCount } = await asAdmin(free, world.database);
  await unlock();
  await checked;
  expect(rowCount).toBe(1);
});

it.each([
  { what: "is gone", found: undefined },
  {
    what: "has another contract",
    found: toolOf("desk/send", { contract: { ...tool.contract, input: { type: "object", required: ["to"] } } }),
  },
  { what: "has another driver", found: toolOf("desk/send", { driver: "mcp" }) },
])("a call of a tool that $what is refused without a question to the database", async ({ found }) => {
  const world = await ownedRun();
  await expect(recheckCall(checkingOf(world).checking, found)).rejects.toStrictEqual(refusal);
  expect((await asAdmin("SELECT FROM dispatched", world.database)).rowCount).toBe(0);
});

it.each([
  "BEGIN",
  "INSERT INTO quasit_lease_acquisitions",
  "SELECT $1 <> ALL",
  "SELECT FROM dbos.workflow_status",
  "WITH",
  "COMMIT",
])("a call is refused when the database is broken at %s", async statement => {
  const world = await ownedRun();
  const broken = new Error("the statement is broken");
  const failing: Send = (text, query) => (text.startsWith(statement) ? Promise.reject(broken) : query());
  const { checking, changes } = checkingOf(world, {}, failing);
  await changes.claim({ entries: [{ key: "one" }] });
  await expect(recheckCall(checking, tool)).rejects.toThrow(FailedCheckError);
});

it.each([
  { where: "it is connected to", statement: "BEGIN" },
  { where: "it is asked for a grant", statement: "SELECT $1 <> ALL" },
])("a check is made again while the database is away as $where, until the call is stopped", async ({ statement }) => {
  const world = await ownedRun();
  const stopping = new AbortController();
  let tries = 0;
  const away: Send = (text, query) => {
    if (!text.startsWith(statement)) {
      return query();
    }
    tries += 1;
    return Promise.reject(new Error("Connection terminated unexpectedly"));
  };
  const { checking } = checkingOf(world, { stops: goingOn({ signal: stopping.signal }) }, away);
  const refused = expect(recheckCall(checking, tool)).rejects.toThrow("stopped");
  await expect.poll(() => tries, patience).toBeGreaterThan(3);
  stopping.abort(new Error("stopped"));
  await refused;
});

it("a check of a request is made again within seconds, however long a run would wait for its owner", async () => {
  const random = vi.spyOn(Math, "random").mockReturnValue(0);
  onTestFinished(() => {
    random.mockRestore();
  });
  const world = await ownedRun();
  let tries = 0;
  const awayOnce: Send = (_, query) =>
    ++tries === 1 ? Promise.reject(new Error("Connection terminated unexpectedly")) : query();
  const reading = { ...soon, schedule: { soonMs: [], slowMs: 60_000 } };
  const { checking } = checkingOf(world, { reading }, awayOnce);
  await expect(Promise.race([recheckCall(checking, tool), setTimeout(5_000)])).resolves.toBeDefined();
});

const ended = (reason: string) => {
  throw new Error(reason);
};

it("a call that is stopped while the database is asked is refused for that", async () => {
  onTestFinished(runsTime.reset);
  const world = await ownedRun();
  const stopping = new AbortController();
  let isTaskOver = false;
  const stops = goingOn({
    signal: stopping.signal,
    refuseStopped: () => {
      if (isTaskOver) {
        ended("task over");
      }
    },
  });
  const during = (then: () => void) => {
    const send: Send = async (text, query) => {
      const answer = await query();
      if (text.startsWith("SELECT FROM dbos.workflow_status")) {
        then();
      }
      return answer;
    };
    const given: Partial<Checking> = { stops };
    return recheckCall(checkingOf(world, given, send).checking, tool);
  };
  await expect(
    during(() => {
      isTaskOver = true;
    }),
  ).rejects.toThrow("task over");
  isTaskOver = false;
  await expect(
    during(() => {
      stopping.abort(new Error("stopped"));
    }),
  ).rejects.toThrow("stopped");
  Object.assign(stops, { signal: new AbortController().signal });
  await expect(
    during(() => {
      runsTime.block(600_000);
    }),
  ).rejects.toMatchObject({ code: "timeout" });
});
