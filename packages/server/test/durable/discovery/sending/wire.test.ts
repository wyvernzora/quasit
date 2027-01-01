import { expect, it, onTestFinished } from "vitest";

import { ok, servePeer } from "../../../../../connections/test/support/peer.js";
import { trustTestServers } from "../../../../../connections/test/support/server.js";
import { patience } from "../../../support/durable/hosted.ts";
import { ownedRun } from "../../../support/durable/local-changes.ts";
import { cancel, takeOver } from "../../../support/durable/sending.ts";
import { holdConnects, holdSockets, wiredRun } from "../../../support/durable/wire.ts";

const post = { method: "POST", path: "/orders", body: { n: 1 } };

it.each([
  ["a new connection over https", "https", holdConnects, 0, takeOver],
  ["a used connection over http", "http", holdSockets, 1, cancel],
] as const)("a request that waited for %s as its run was lost sends no byte", async (_, scheme, hold, before, lose) => {
  trustTestServers();
  const world = await ownedRun();
  const peer = await servePeer(scheme, socket => socket.write(ok));
  const desk = { driver: "http", baseUrl: String(peer.url()) };
  const { call, discovered } = wiredRun(world, { desk }, ["desk/request"]);
  const listing = await discovered();
  for (let nth = 0; nth < before; nth++) {
    await expect(call(listing, "desk/request", post)).resolves.toMatchObject({ status: 200 });
  }
  const held = hold(peer.url().port);
  onTestFinished(held.open);
  const called = call(listing, "desk/request", post).catch((error: unknown) => error);
  await expect.poll(held.come, patience).toBe(1);
  await lose(world.database, world.owner.id);
  held.open();
  await called;
  expect(peer.parts).toHaveLength(before);
});
