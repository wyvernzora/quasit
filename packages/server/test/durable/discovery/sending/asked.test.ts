import type { ServerResponse } from "node:http";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "vitest";

import { answer, serveRaw } from "../../../../../driver-mcp/test/support/raw-mcp.js";
import { resourceGates } from "../../../../dist/saved/install/gates.js";
import { ask } from "../../../support/durable/cancelling.ts";
import { runsTime } from "../../../support/durable/clock.ts";
import { patience } from "../../../support/durable/hosted.ts";
import { gate } from "../../../support/durable/library.ts";
import { ownedRun } from "../../../support/durable/local-changes.ts";
import { dispatched, revoke, type Send } from "../../../support/durable/local-writes.ts";
import { wiredRun } from "../../../support/durable/wire.ts";

const tools = [{ name: "one", description: "one", inputSchema: { type: "object" } }];
const done = { content: [{ type: "text", text: "done" }] };
const results: Record<string, object> = { "tools/list": { tools }, "tools/call": done };

/** A server that answers requests of this method on a stream, where the test has it ask for something meanwhile. */
async function askingServer(streamed: "tools/list" | "tools/call") {
  let stream: ServerResponse | undefined;
  let id: number | undefined;
  const write = (message: object) => stream?.write(`data: ${JSON.stringify({ jsonrpc: "2.0", ...message })}\n\n`);
  const server = await serveRaw(tools, (message, response) => {
    if (message.method !== streamed) {
      return false;
    }
    ({ id } = message);
    response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "raw" });
    response.flushHeaders();
    stream = response;
    return true;
  });
  return {
    connections: { desk: { driver: "mcp", url: server.url } },
    methods: server.methods,
    isAsked: () => stream !== undefined,
    ping: () => write({ id: "asked", method: "ping" }),
    finish: () => write({ id, result: results[streamed] }),
    /** How many answers it has got. They name no method. */
    answers: () => server.methods.filter(method => !method).length,
  };
}

/** Stands between the checks and the database, and does there what the test says from some point on. */
function between() {
  const state: { act: Send } = { act: (_, query) => query() };
  const send: Send = (text, query) => state.act(text, query);
  return { state, send };
}

const broken: Send = () => Promise.reject(new Error("the statement is broken"));

/** A run whose call has come to the server, which has not answered it. */
async function calling(wiring: Parameters<typeof wiredRun>[3] = {}, signal?: AbortSignal) {
  const world = await ownedRun();
  const server = await askingServer("tools/call");
  const run = wiredRun(world, server.connections, ["desk/one"], wiring);
  const called = run.call(await run.discovered(), "desk/one", {}, signal);
  const ended = Promise.allSettled([called]).then(([end]) => end);
  await expect.poll(server.isAsked, patience).toBe(true);
  return { world, server, run, ended };
}

it("a call whose connection is replaced meanwhile goes on to answer its server on the old one", async () => {
  const gates = resourceGates();
  const change = (generation: number) => gates.close(generation, new Map([["account", "present"]]));
  const first = change(0);
  first.committed();
  await first.install("account", () => Promise.resolve({ release: () => undefined }));
  const { server, ended } = await calling({ connected: holder => ({ holder, gates, closureOf: () => ["account"] }) });
  change(1).committed();
  server.ping();
  await expect.poll(server.answers, patience).toBe(1);
  server.finish();
  await expect(ended).resolves.toMatchObject({ value: done });
});

it("a call ends at once without its answer when one to its server is refused, and sends nothing more", async () => {
  const { world, server, run, ended } = await calling();
  await revoke(world.database, "desk_one");
  server.ping();
  await expect(Promise.race([ended, setTimeout(5_000)])).resolves.toMatchObject({
    reason: { name: "LostAnswerError" },
  });
  // Whether the server has acted on the call is not known.
  expect(run.stops()).toEqual([[expect.objectContaining({ name: "LostAnswerError" })]]);
  server.ping();
  // The client tells the server of the end by itself.
  await expect.poll(() => server.methods.slice(5), patience).toEqual(["notifications/cancelled"]);
  await setTimeout(100);
  expect(server.methods).toHaveLength(6);
});

it("a call whose server asks once the run's time is over, before any timer tells, ends as that", async () => {
  const { server, run, ended } = await calling();
  runsTime.block(600_000);
  server.ping();
  await expect(ended).resolves.toMatchObject({ reason: { code: "timeout" } });
  expect(run.stops()).toEqual([]);
});

it("a call that was sent goes on without answering its server once its run is asked to be cancelled", async () => {
  const { state, send } = between();
  const { world, server, ended } = await calling({ send });
  await ask(world, world.owner.id);
  const refused = gate();
  state.act = async (text, query) => {
    const answered = await query();
    void (text.includes("quasit_run_cancellation") && refused.pass());
    return answered;
  };
  server.ping();
  await expect.poll(refused.come, patience).toBe(1);
  await setTimeout(100);
  server.finish();
  await expect(ended).resolves.toMatchObject({ value: done });
  expect(server.methods).toHaveLength(5);
});

it("a check that fails once its call has its answer does nothing to the run", async () => {
  const { state, send } = between();
  const { server, run, ended } = await calling({ send });
  const held = gate();
  state.act = async (...given) => {
    await held.pass();
    return broken(...given);
  };
  server.ping();
  await expect.poll(held.come, patience).toBe(1);
  server.finish();
  await expect(ended).resolves.toMatchObject({ value: done });
  held.open();
  await expect.poll(() => run.late.size, patience).toBe(1);
  await setTimeout(100);
  expect(run.stops()).toEqual([]);
  expect(server.answers()).toBe(0);
});

it("each answer to what the server asks during a call has a check of its own, one after another", async () => {
  const { state, send } = between();
  const { world, server, ended } = await calling({ send });
  const before = await dispatched(world.database);
  let open = 0;
  const seen: number[] = [];
  state.act = async (text, query) => {
    open += text.startsWith("BEGIN") ? 1 : 0;
    seen.push(open);
    const answered = await query();
    open -= text === "COMMIT" ? 1 : 0;
    return answered;
  };
  const asked = 30;
  for (let count = 0; count < asked; count += 1) {
    server.ping();
  }
  await expect.poll(server.answers, patience).toBe(asked);
  server.finish();
  await expect(ended).resolves.toMatchObject({ value: done });
  expect(Math.max(...seen)).toBe(1);
  expect(await dispatched(world.database)).toBe((before ?? 0) + asked);
});

it("no source is asked any more as soon as the check of an answer to another has failed", async () => {
  const world = await ownedRun();
  const { state, send } = between();
  const server = await askingServer("tools/list");
  const held = gate();
  const shop = await serveRaw(tools, ({ id, method }, response) => {
    if (method === "tools/list") {
      void held.pass().then(() => {
        answer(response, id, { tools, nextCursor: "2" });
      });
    }
    return method === "tools/list";
  });
  const connections = { ...server.connections, shop: { driver: "mcp", url: shop.url } };
  const { discovered } = wiredRun(world, connections, ["desk/one", "shop/one"], { send });
  const ended = Promise.allSettled([discovered()]).then(([end]) => end);
  await expect.poll(() => server.isAsked() && held.come() === 1, patience).toBe(true);
  state.act = broken;
  server.ping();
  const end = await Promise.race([ended, setTimeout(5_000)]);
  held.open();
  expect(end).toMatchObject({ reason: { name: "FailedCheckError" } });
  await setTimeout(100);
  expect(shop.methods.filter(method => method === "tools/list")).toHaveLength(1);
});

it("a call that is stopped from elsewhere is cancelled at its server once, and no other request follows", async () => {
  const caller = new AbortController();
  const { server, run, ended } = await calling({}, caller.signal);
  caller.abort(new Error("stopped"));
  await expect(ended).resolves.toMatchObject({ reason: { message: "stopped" } });
  server.ping();
  // What is left is of the listing.
  await expect.poll(() => run.late.size, patience).toBe(1);
  await setTimeout(100);
  expect(server.methods.slice(4)).toEqual(["tools/call", "notifications/cancelled"]);
  // Nobody knows whether the call was carried out, but the one who stopped it said so.
  expect(run.stops()).toEqual([]);
});
