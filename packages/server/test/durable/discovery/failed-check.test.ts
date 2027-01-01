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
import { settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";

const granting = { tools: [], policy: () => true, checkOwner: () => Promise.resolve() };

/** A database that finds nothing amiss, where this happens as the first check is committed. */
function hostWith(happen: () => void): ChangeHost {
  let commits = 0;
  const connect = async () => {
    const session = await contentHost.sessions.connect();
    const query = (text: string) => {
      if (text === "COMMIT" && ++commits === 1) {
        happen();
      }
      return session.query(text);
    };
    return { ...session, query };
  };
  return { ...contentHost, sessions: { connect: connect as never } };
}

durableTest.for([
  [
    "fails",
    () => {
      throw new Error("the database is away");
    },
  ],
  [
    "is a second old when the request could go",
    () => {
      runsTime.block(1_000);
    },
  ],
] as const)("a run ends whose check of a call %s, though its task goes on", async ([, happen], { durable }) => {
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
  await expect(durable.runs().result(id)).rejects.toThrow("internal");
  expect(peer.parts).toEqual([]);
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
