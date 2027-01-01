import { expect, it, onTestFinished } from "vitest";

import { serveRaw } from "../../../../../driver-mcp/test/support/raw-mcp.js";
import { ok, servePeer } from "../../../../../connections/test/support/peer.js";
import { trustTestServers } from "../../../../../connections/test/support/server.js";
import { patience } from "../../../support/durable/hosted.ts";
import { ownedRun } from "../../../support/durable/local-changes.ts";
import { readyConnections } from "../../../support/durable/ready-connections.ts";
import { cancel, takeOver } from "../../../support/durable/sending.ts";
import { holdCloses, holdConnects, holdSockets, wiredRun } from "../../../support/durable/wire.ts";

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

/** A connection to a server that gets a call and never answers it. */
const silent = {
  http: async () => {
    const peer = await servePeer("http");
    const entry = { driver: "http", baseUrl: String(peer.url()) };
    return { entry, target: "desk/request", port: peer.url().port, calls: () => peer.parts.length };
  },
  mcp: async () => {
    const tools = [{ name: "one", description: "one", inputSchema: { type: "object" } }];
    const { url, methods } = await serveRaw(tools, ({ method }) => method === "tools/call");
    const calls = () => methods.filter(method => method === "tools/call").length;
    return { entry: { driver: "mcp", url }, target: "desk/one", port: new URL(url).port, calls };
  },
};

it.each(["http", "mcp"] as const)(
  "a stopped %s call holds its connection until the socket has closed",
  async driver => {
    const { entry, target, port, calls } = await silent[driver]();
    const held = { acquired: 0, released: 0 };
    const run = wiredRun(await ownedRun(), { desk: entry }, [target], {
      connected: holder =>
        readyConnections({
          acquire: () => {
            const lease = holder.acquire();
            held.acquired += 1;
            const release = () => {
              held.released += 1;
              lease.release();
            };
            return { ...lease, release };
          },
        }),
    });
    const listing = await run.discovered();
    const caller = new AbortController();
    const called = run.call(listing, target, driver === "http" ? post : {}, caller.signal);
    await expect.poll(calls, patience).toBe(1);
    const before = { ...held };
    const closing = holdCloses(port);
    caller.abort(new Error("stopped"));
    await expect(called).rejects.toThrow("stopped");
    await expect.poll(closing.come, patience).toBeGreaterThan(0);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(held).toEqual(before);
    expect(held.acquired - held.released).toBe(1);
    closing.open();
    await Promise.all(run.late);
    expect(held).toEqual({ acquired: before.acquired, released: before.released + 1 });
  },
);
