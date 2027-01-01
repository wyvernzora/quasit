import { expect, onTestFinished } from "vitest";

import { servePeer } from "../../../../connections/test/support/peer.js";
import { guardedHolder } from "../../../dist/durable/discovery/sending/drivers.js";
import { taskOf } from "../../support/durable/graph.ts";
import { outline } from "../../support/durable/hosted.ts";
import { reachOver } from "../../support/durable/reach.ts";
import { interruptions } from "../../support/durable/recorded.ts";
import { settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";

const post = { method: "POST", path: "/orders", body: {} };

durableTest("a run sends nothing more once an answer was lost, whatever its tasks catch", async ({ durable }) => {
  const peer = await servePeer("http", socket => socket.destroy());
  const holder = guardedHolder(() => ({ value: "fake-credential" }));
  onTestFinished(() => holder.close());
  holder.apply({ desk: { driver: "http", baseUrl: String(peer.url()) } }, { tasks: new Map(), mounts: [] });
  const server = {
    reach: reachOver(holder),
    connections: holder,
    tools: [],
    policy: () => true,
    checkOwner: () => Promise.resolve(),
  };
  const caught: unknown[] = [];
  const tasks = [taskOf("root", ["desk/request", "child"]), taskOf("child", ["desk/request"])];
  const id = await startSourced(durable, server, tasks, {
    handlers: {
      root: async ({ call }) => {
        // They wait for their turn as the first one is sent.
        const beside = [settled(call("desk_request", post)), settled(call("child", {}))];
        caught.push(await settled(call("desk_request", post)), ...(await Promise.all(beside)));
        caught.push(await settled(call("desk_request", post)));
        return {};
      },
    },
  });
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(caught).toHaveLength(4);
  expect(peer.parts).toHaveLength(1);
  expect((await outline(durable.database, id)).filter(step => step.endsWith("result"))).toEqual([]);
  expect(await interruptions(durable.database, id)).toMatchObject([{ reason: "unanswered_call", path: "0/0" }]);
});
