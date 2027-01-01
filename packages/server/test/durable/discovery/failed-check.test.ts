import { once } from "node:events";

import { expect, onTestFinished } from "vitest";

import type { ChangeHost } from "../../../dist/durable/changes/make.js";
import { guardedHolder } from "../../../dist/durable/discovery/sending/drivers.js";
import { ok, servePeer } from "../../../../connections/test/support/peer.js";
import { runsTime } from "../../support/durable/clock.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { patience, statusOf } from "../../support/durable/hosted.ts";
import { reachOver } from "../../support/durable/reach.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { contentHost } from "../../support/durable/sending.ts";
import { outputOfRun, settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";

const granting = { tools: [], policy: () => true, checkOwner: () => Promise.resolve() };

/** A database that finds nothing amiss, where this happens as the first check is committed. */
function hostWith(happen: () => void): ChangeHost {
  let commits = 0;
  const connect = async () => {
    const session = await contentHost.sessions.connect();
    const query = async (text: string) => {
      if (text === "COMMIT" && ++commits === 1) {
        happen();
      }
      return session.query(text);
    };
    return { ...session, query };
  };
  return { ...contentHost, sessions: { connect: connect as never } };
}

/** A run that makes this call twice and catches what it ends with, over a database where this happens at the first. */
async function callingTwice(durable: DurableWorker, happen: () => void) {
  onTestFinished(runsTime.reset);
  const peer = await servePeer("http", socket => socket.write(ok));
  const holder = guardedHolder(() => ({ value: "fake-credential" }));
  onTestFinished(() => holder.close());
  holder.apply({ desk: { driver: "http", baseUrl: String(peer.url()) } }, { tasks: new Map(), mounts: [] });
  const server = { ...granting, connections: holder, reach: reachOver(holder, hostWith(happen)) };
  const post = { method: "POST", path: "/orders", body: {} };
  const id = await startSourced(durable, server, [taskOf("root", ["desk/request"])], {
    handlers: {
      root: async ({ call }) => ({
        first: await settled(call("desk_request", post)),
        second: await settled(call("desk_request", post)),
      }),
    },
  });
  return { id, peer };
}

durableTest("a run ends whose check of a call is broken, though its task goes on", async ({ durable }) => {
  const { id, peer } = await callingTwice(durable, () => {
    throw new Error("the statement is broken");
  });
  await expect(durable.runs().result(id)).rejects.toThrow("internal");
  expect(peer.parts).toEqual([]);
});

durableTest.for([
  [
    "loses its connection",
    () => {
      throw new Error("Connection terminated unexpectedly");
    },
  ],
  [
    "takes a second to be confirmed",
    () => {
      runsTime.block(1_000);
    },
  ],
] as const)("a check of a call that %s is made again, and the run goes on", async ([, happen], { durable }) => {
  const { id, peer } = await callingTwice(durable, happen);
  const answered = expect.objectContaining({ status: 200 }) as unknown;
  await expect(outputOfRun(durable, id)).resolves.toEqual({ first: answered, second: answered });
  expect(peer.parts).toHaveLength(2);
});

durableTest(
  "a run ends at once if the check of one source fails while another does not answer",
  async ({ durable }) => {
    const world = scripted({ silent: [], failing: [toolOf("failing/one")] });
    const asked = Promise.withResolvers<undefined>();
    world.answer("silent", async signal => {
      asked.resolve(undefined);
      await once(signal, "abort");
      throw new Error("Stopped");
    });
    const holdPermission: ChangeHost["holdPermission"] = async (_, { binding }) => {
      if (binding.alias === "silent_one") {
        return true;
      }
      await asked.promise;
      throw new Error("the database is away");
    };
    const { connections } = world;
    const server = { ...granting, connections, reach: reachOver(connections, { ...contentHost, holdPermission }) };
    const id = await startSourced(durable, server, [taskOf("root", ["silent/one", "failing/one"])]);
    await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
    await expect(durable.runs().result(id)).rejects.toThrow("internal");
    expect(world.requests).toEqual(["list silent.sentinel sentinel-1"]);
    expect(world.leases).toEqual({ acquired: 2, released: 2 });
  },
);
