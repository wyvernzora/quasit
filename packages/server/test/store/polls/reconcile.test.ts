import { expect, it, vi } from "vitest";

import type { PollOwner } from "../../../src/durable/changes/owner.js";
import { reconcilePolls } from "../../../src/store/polls/reconcile.js";
import { takeInstallation } from "../../../src/store/saved/bootstrap.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";
import { polledWorkspace, type PolledWorkspace, timed } from "../../support/store/polls.js";

vi.setConfig({ testTimeout: 60_000 });

const batch = { kind: "returned", items: [1], cursor: 501 } as const;
const timeout = { kind: "failed", error: "timeout" } as const;
const interrupted = { disposition: "interrupted", reason: null };
const next = timed({ decisionId: "poll-2" });

type Before = (world: PolledWorkspace, owner: PollOwner) => unknown;
const deaths: [string, Before, { disposition: string; reason: string | null }][] = [
  ["had not ended", () => undefined, interrupted],
  ["was to stop", ({ stop }) => stop("poll-1"), interrupted],
  [
    "had returned but was not decided",
    ({ loseCommit, decide }, owner) => loseCommit(false, () => decide(owner, batch)),
    interrupted,
  ],
  [
    "had failed while its source still ran",
    ({ decide }, owner) => decide(owner, timeout, { settled: false }),
    { disposition: "failed", reason: "timeout" },
  ],
];

withPostgres("the polls that a server left", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** The next server, after the one that has the session died. */
  async function restart({ takeOver, session }: PolledWorkspace, dying = session) {
    await opening.terminate(dying);
    const server = await takeOver();
    await server.stores.decide(({ db }) => takeInstallation(db));
    return server;
  }

  it.each(deaths)("let go of the automation once, where one %s", async (_, happen, end) => {
    const world = await polledWorkspace(url(), opening);
    const { reserve, reserved, returned, polls, progress, occupied, rows } = world;
    const owner = await reserved();
    await returned(500);
    await happen(world, owner);
    const server = await restart(world);
    expect(await reserve(next, server.stores)).toEqual({ state: "refused", reason: "busy" });

    await reconcilePolls(server.stores.decide);
    expect(await polls()).toEqual([{ id: "poll-1", ...end, runId: null }]);
    expect(await progress()).toMatchObject({ revision: "0", cursor: 500 });
    expect(await occupied()).toEqual([{ id: "poll-1", phase: "poll", isOpen: false }]);
    const after = await rows();
    const later = await restart(world, server.session);
    await reconcilePolls(later.stores.decide);
    expect(await rows()).toEqual(after);
    expect(await reserve(next, later.stores)).toMatchObject({ state: "reserved", cursor: 500 });
  });

  it("stay as they are where one was admitted or belongs to the present server", async () => {
    const world = await polledWorkspace(url(), opening);
    await world.decide(await world.reserved(), batch);
    const server = await restart(world);
    await reconcilePolls(server.stores.decide);
    world.change({ overlap: true });
    await world.pool.query("UPDATE quasit_workflow_occupancy SET phase = 'running' WHERE phase = 'queued'");
    expect(await world.reserve(next, server.stores)).toMatchObject({ state: "reserved" });
    const before = await world.rows();
    await reconcilePolls(server.stores.decide);
    expect(await world.rows()).toEqual(before);
  });
});
