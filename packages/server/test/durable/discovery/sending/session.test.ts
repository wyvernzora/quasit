import type { ServerResponse } from "node:http";
import { setTimeout } from "node:timers/promises";

import { expect, it, onTestFinished } from "vitest";

import { answer, serveRaw } from "../../../../../driver-mcp/test/support/raw-mcp.js";
import { resourceGates } from "../../../../dist/saved/install/gates.js";
import { ask } from "../../../support/durable/cancelling.ts";
import { patience } from "../../../support/durable/hosted.ts";
import { gate } from "../../../support/durable/library.ts";
import { ownedRun } from "../../../support/durable/local-changes.ts";
import { dispatched, revoke } from "../../../support/durable/local-writes.ts";
import { cancel, takeOver } from "../../../support/durable/sending.ts";
import { wiredRun } from "../../../support/durable/wire.ts";

const tool = (name: string) => ({ name, description: name, inputSchema: { type: "object" } });
const done = { content: [{ type: "text", text: "done" }] };

/** A server with two pages of one tool each, which waits before it answers a message that a test holds. */
async function pagedServer() {
  const gates = new Map<string, ReturnType<typeof gate>>();
  const server = await serveRaw([], ({ id, method, params }, response) => {
    const { cursor } = (params ?? {}) as { cursor?: string };
    const answers: Record<string, object> = {
      "tools/list": cursor ? { tools: [tool("two")] } : { tools: [tool("one")], nextCursor: "2" },
      "tools/call": done,
    };
    const result = answers[method];
    if (!result) {
      return false;
    }
    const held = gates.get(method + (cursor ?? ""));
    void Promise.resolve(held?.pass()).then(() => {
      answer(response, id, result);
    });
    return true;
  });
  const hold = (what: string) => {
    const held = gate();
    gates.set(what, held);
    onTestFinished(held.open);
    return held;
  };
  return { ...server, hold, connections: { desk: { driver: "mcp", url: server.url } } };
}

/** One message of the server, as an event on a stream that it leaves open. */
function streamed(response: ServerResponse, message: object) {
  if (!response.headersSent) {
    response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "raw" });
  }
  response.write(`data: ${JSON.stringify({ jsonrpc: "2.0", ...message })}\n\n`);
}

const pages = ["tools/list", "tools/list"];
const opening = ["initialize", "notifications/initialized"];

it("each message of a session has a check of its own, and so has each of two calls at once", async () => {
  const world = await ownedRun();
  const server = await pagedServer();
  const { call, discovered, late } = wiredRun(world, server.connections, ["desk/one", "desk/two"]);
  const listing = await discovered();
  expect(server.methods).toEqual([...opening, ...pages]);
  expect(await dispatched(world.database)).toBe(4);

  const held = server.hold("tools/call");
  const stopping = new AbortController();
  const stopped = call(listing, "desk/two", {}, stopping.signal).catch((error: unknown) => error);
  const neighbour = call(listing, "desk/two", {});
  await expect.poll(held.come, patience).toBe(2);
  expect(late.size).toBe(3);
  expect(server.methods.slice(4).sort()).toEqual([...pages, ...pages, "tools/call", "tools/call"].sort());
  expect(await dispatched(world.database)).toBe(10);

  stopping.abort(new Error("stopped by the test"));
  await stopped;
  // The client tells the server of it by itself, and nothing else goes out for that.
  await expect.poll(() => server.methods.slice(10), patience).toEqual(["notifications/cancelled"]);
  held.open();
  await expect(neighbour).resolves.toMatchObject({ content: done.content });
  await revoke(world.database, "desk_two");
  const both = ["desk/two", "desk/one"].map(target => call(listing, target, {}));
  await expect(Promise.allSettled(both)).resolves.toMatchObject([{ status: "rejected" }, { status: "fulfilled" }]);
  // The refusal can have the other call open a session of its own.
  expect(server.methods.slice(11).filter(method => !opening.includes(method))).toEqual([...pages, "tools/call"]);
  // What the discovery asked for stays there, and no call does once it has let go of its connection.
  await expect.poll(() => late.size, patience).toBe(1);
});

it.each([
  { what: "a later page of its tools", at: "tools/list", lose: takeOver, sent: ["tools/list"] },
  { what: "the call itself", at: "tools/list2", lose: cancel, sent: pages },
])("a run that is lost before $what sends no more on its session, and stops", async ({ at, lose, sent }) => {
  const world = await ownedRun();
  const server = await pagedServer();
  const { call, discovered, stops } = wiredRun(world, server.connections, ["desk/two"]);
  const listing = await discovered();
  const held = server.hold(at);
  const refused = expect(call(listing, "desk/two", {})).rejects.toMatchObject({ name: "OwnerLostError" });
  await expect.poll(held.come, patience).toBe(1);
  await lose(world.database, world.owner.id);
  held.open();
  await refused;
  expect(server.methods.slice(4)).toEqual(sent);
  expect(stops()).toEqual([[expect.objectContaining({ name: "OwnerLostError" })]]);
});

it("a run that is lost while its sources list has no listing, and none of them is said to be unavailable", async () => {
  const world = await ownedRun();
  const server = await pagedServer();
  const { discovered } = wiredRun(world, server.connections, ["desk/two"]);
  const held = server.hold("tools/list");
  const refused = expect(discovered()).rejects.toMatchObject({ name: "OwnerLostError" });
  await expect.poll(held.come, patience).toBe(1);
  await takeOver(world.database, world.owner.id);
  held.open();
  await refused;
  expect(server.methods).toEqual([...opening, "tools/list"]);
});

it.each(["a source is asked", "a call is made"])(
  "a run that somebody asks to cancel before %s sends nothing for it, and goes on until that is decided",
  async what => {
    const world = await ownedRun();
    const server = await pagedServer();
    const { call, discovered, stops, cancellation } = wiredRun(world, server.connections, ["desk/two"]);
    const listing = await discovered();
    await ask(world, world.owner.id);
    const asking = what === "a source is asked" ? discovered() : call(listing, "desk/two", {}, cancellation.decided);
    const ended = expect(asking).rejects.toMatchObject({ name: "ConfirmedCancellationError" });
    await expect.poll(cancellation.isClosed, patience).toBe(true);
    expect(stops()).toEqual([]);
    cancellation.decide();
    await ended;
    expect(server.methods).toEqual([...opening, ...pages]);
  },
);

it("a source to which no binding is granted any more hears nothing, whatever another is granted", async () => {
  const world = await ownedRun();
  const server = await pagedServer();
  const shop = await pagedServer();
  await revoke(world.database, "desk_two");
  const connections = { ...server.connections, shop: shop.connections.desk };
  const { discovered } = wiredRun(world, connections, ["desk/two", "shop/two"]);
  await expect(discovered()).resolves.toMatchObject([
    { name: "desk", status: "unavailable" },
    { name: "shop", status: "listed" },
  ]);
  expect(server.methods).toEqual([]);
  expect(shop.methods).toEqual([...opening, ...pages]);
});

it("an answer to what the server asks during a call is sent, after a check of its own", async () => {
  const world = await ownedRun();
  let answerCall: () => void;
  const server = await serveRaw([tool("one")], ({ id, method }, response) => {
    if (method === "tools/call") {
      answerCall = () => {
        streamed(response, { id, result: done });
      };
      streamed(response, { id: "asked", method: "ping" });
      return true;
    }
    if ((id as unknown) === "asked") {
      response.writeHead(202).end();
      answerCall();
      return true;
    }
    return false;
  });
  const { call, discovered } = wiredRun(world, { desk: { driver: "mcp", url: server.url } }, ["desk/one"]);
  const listing = await discovered();
  const called = call(listing, "desk/one", {});
  await expect.poll(() => server.methods.slice(3), patience).toEqual(["tools/list", "tools/call", undefined]);
  await expect(called).resolves.toMatchObject({ content: done.content });
  expect(await dispatched(world.database)).toBe(6);
});

it("a source is asked once its connection is ready, and for no more once that was replaced", async () => {
  const world = await ownedRun();
  const server = await pagedServer();
  const gates = resourceGates();
  const change = () => gates.close(1, new Map([["account", "present"]]));
  const install = async (replacement: ReturnType<typeof change>) => {
    replacement.committed();
    await replacement.install("account", () => Promise.resolve({ release: () => undefined }));
  };
  const first = change();
  const { discovered } = wiredRun(world, server.connections, ["desk/two"], holder => ({
    holder,
    gates,
    closureOf: () => ["account"],
  }));
  const held = server.hold("tools/list");
  const listing = discovered();
  await setTimeout(100);
  expect(server.methods).toEqual([]);
  await install(first);
  await expect.poll(held.come, patience).toBe(1);
  // It is ready again before the next page, but not as it was.
  await install(change());
  held.open();
  await expect(listing).resolves.toEqual([{ name: "desk", status: "unavailable" }]);
  expect(server.methods).toEqual([...opening, "tools/list"]);
});
